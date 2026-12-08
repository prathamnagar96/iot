package com.navguide.data

import android.content.Context
import com.navguide.ble.IBeaconReading
import com.navguide.core.PortalInstitutionSummary
import com.navguide.core.PortalVenueConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

data class PortalSyncResult(
    val config: PortalVenueConfig,
    val changed: Boolean
)

data class TelemetryItem(
    val type: String,
    val minor: Int? = null,
    val rssi: Int? = null,
    val nodeId: String? = null,
    val destId: String? = null,
    val steps: Int? = null
)

/**
 * Cloud sync, real-time SSE listener, SOS escalation, and telemetry client for the
 * NavGuide Institution Portal.
 */
object PortalSyncClient {

    private const val TIMEOUT_MS = 4000

    suspend fun checkHealth(baseUrl: String): String = withContext(Dispatchers.IO) {
        val cleanBase = baseUrl.trim().trimEnd('/')
        val body = httpGet("$cleanBase/api/health")
        val obj = JSONObject(body)
        val dbMode = obj.optString("dbMode", "unknown")
        val storageMode = obj.optString("storageMode", "unknown")
        "Connected ($dbMode · $storageMode)"
    }

    suspend fun fetchInstitutions(baseUrl: String, query: String = ""): List<PortalInstitutionSummary> =
        withContext(Dispatchers.IO) {
            val cleanBase = baseUrl.trim().trimEnd('/')
            val urlStr = if (query.isBlank()) {
                "$cleanBase/api/public/institutions"
            } else {
                "$cleanBase/api/public/institutions?q=${URLEncoder.encode(query, "UTF-8")}"
            }
            val body = httpGet(urlStr)
            PortalInstitutionSummary.parseListJson(body)
        }

    suspend fun discoverAndCache(
        context: Context,
        baseUrl: String,
        uuid: String,
        major: Int? = null
    ): PortalSyncResult = withContext(Dispatchers.IO) {
        val cleanBase = baseUrl.trim().trimEnd('/')
        val encodedUuid = URLEncoder.encode(uuid.trim(), "UTF-8")
        val urlStr = buildString {
            append("$cleanBase/api/public/discover?uuid=$encodedUuid")
            if (major != null) append("&major=$major")
        }
        val raw = httpGet(urlStr)
        val previous = MapRepository.loadVenueConfig(context)
        val updated = MapRepository.saveDiscoveryPayload(context, raw)
        val changed = previous == null ||
            previous.buildingId != updated.buildingId ||
            previous.version != updated.version ||
            previous.updatedAt != updated.updatedAt ||
            previous.liveStatus != updated.liveStatus ||
            previous.mapDoc != updated.mapDoc
        PortalSyncResult(updated, changed)
    }

    /**
     * Subscribes to real-time Server-Sent Events (`facility_update`) from the cloud portal
     * with automatic reconnect. Runs until the calling coroutine is cancelled.
     */
    suspend fun subscribeFacilityEvents(
        baseUrl: String,
        uuid: String,
        major: Int?,
        onFacilityUpdate: suspend () -> Unit
    ) = withContext(Dispatchers.IO) {
        val cleanBase = baseUrl.trim().trimEnd('/')
        val encodedUuid = URLEncoder.encode(uuid.trim(), "UTF-8")
        val urlStr = buildString {
            append("$cleanBase/api/public/events?uuid=$encodedUuid")
            if (major != null) append("&major=$major")
        }
        while (currentCoroutineContext().isActive) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = TIMEOUT_MS
                    readTimeout = 35_000
                    setRequestProperty("Accept", "text/event-stream")
                }
                if (conn.responseCode in 200..299) {
                    val reader = BufferedReader(InputStreamReader(conn.inputStream))
                    var eventName = ""
                    while (currentCoroutineContext().isActive) {
                        val line = reader.readLine() ?: break
                        when {
                            line.startsWith("event:") -> eventName = line.removePrefix("event:").trim()
                            line.startsWith("data:") && eventName == "facility_update" -> {
                                onFacilityUpdate()
                            }
                            line.isEmpty() -> eventName = ""
                        }
                    }
                }
            } catch (c: CancellationException) {
                throw c
            } catch (_: Exception) {
                // Offline or transient disconnect — retry after backoff
            } finally {
                try { conn?.disconnect() } catch (_: Exception) { }
            }
            delay(5_000)
        }
    }

    suspend fun sendSosAlert(
        baseUrl: String,
        uuid: String,
        major: Int,
        nodeId: String?,
        nodeName: String?,
        floor: Int?,
        nearbyBeacons: List<IBeaconReading>,
        batteryPct: Int?,
        note: String = "Emergency SOS triggered from NavGuide mobile app"
    ): Boolean = withContext(Dispatchers.IO) {
        try {
            val cleanBase = baseUrl.trim().trimEnd('/')
            val payload = JSONObject().apply {
                put("uuid", uuid)
                put("major", major)
                if (nodeId != null) put("nodeId", nodeId)
                if (nodeName != null) put("nodeName", nodeName)
                if (floor != null) put("floor", floor)
                if (batteryPct != null) put("batteryPct", batteryPct)
                put("note", note)
                put("nearbyBeacons", JSONArray().apply {
                    nearbyBeacons.take(5).forEach { r ->
                        put(JSONObject().apply {
                            put("minor", r.minor)
                            put("rssi", r.rssi)
                            put("distanceM", r.distance)
                        })
                    }
                })
            }
            httpPostJson("$cleanBase/api/public/sos", payload.toString())
            true
        } catch (_: Exception) {
            false
        }
    }

    suspend fun sendTelemetryBatch(
        baseUrl: String,
        uuid: String,
        major: Int,
        events: List<TelemetryItem>
    ): Boolean = withContext(Dispatchers.IO) {
        if (events.isEmpty()) return@withContext true
        try {
            val cleanBase = baseUrl.trim().trimEnd('/')
            val payload = JSONObject().apply {
                put("uuid", uuid)
                put("major", major)
                put("events", JSONArray().apply {
                    events.forEach { ev ->
                        put(JSONObject().apply {
                            put("type", ev.type)
                            if (ev.minor != null) put("minor", ev.minor)
                            if (ev.rssi != null) put("rssi", ev.rssi)
                            if (ev.nodeId != null) put("nodeId", ev.nodeId)
                            if (ev.destId != null) put("destId", ev.destId)
                            if (ev.steps != null) put("steps", ev.steps)
                        })
                    }
                })
            }
            httpPostJson("$cleanBase/api/public/telemetry", payload.toString())
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun httpGet(urlStr: String): String {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            setRequestProperty("Accept", "application/json")
        }
        try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            if (code !in 200..299) {
                throw IllegalStateException("Portal returned HTTP $code: $text")
            }
            return text
        } finally {
            conn.disconnect()
        }
    }

    private fun httpPostJson(urlStr: String, jsonBody: String): String {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
        }
        try {
            conn.outputStream.use { it.write(jsonBody.toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            if (code !in 200..299) {
                throw IllegalStateException("Portal returned HTTP $code: $text")
            }
            return text
        } finally {
            conn.disconnect()
        }
    }
}
