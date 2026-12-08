package com.navguide.core

import org.json.JSONArray
import org.json.JSONObject

data class RfConfig(
    val snapDistanceM: Double = 3.0,
    val snapRssiMin: Int = -75,
    val hysteresisDb: Int = 6,
    val confirmationsNeeded: Int = 2,
    val floorTransitionPenaltyM: Double = 25.0
)

data class EdgeOverride(
    val from: String,
    val to: String,
    val severity: String,
    val penaltyM: Double = 25.0,
    val title: String = ""
)

data class LiveStatus(
    val disabledNodeIds: Set<String> = emptySet(),
    val edgeOverrides: List<EdgeOverride> = emptyList()
)

data class PortalVenueConfig(
    val institutionId: String,
    val institutionName: String,
    val institutionCategory: String,
    val emergencyPhone: String?,
    val buildingId: String,
    val buildingName: String,
    val major: Int,
    val version: Int,
    val updatedAt: String,
    val rfConfig: RfConfig,
    val mapDoc: MapDoc,
    val liveStatus: LiveStatus
) {
    val displayTitle: String
        get() = "$institutionName — $buildingName"

    companion object {
        fun parseDiscoveryJson(rawJson: String): PortalVenueConfig {
            val root = JSONObject(rawJson)
            val inst = root.getJSONObject("institution")
            val bldg = root.getJSONObject("building")
            val rfObj = root.optJSONObject("rfConfig") ?: JSONObject()
            val mapObj = root.getJSONObject("mapDoc")
            val liveObj = root.optJSONObject("liveStatus") ?: JSONObject()

            val disabledArr = liveObj.optJSONArray("disabledNodeIds") ?: JSONArray()
            val disabledIds = (0 until disabledArr.length())
                .map { disabledArr.getString(it) }
                .toSet()

            val overridesArr = liveObj.optJSONArray("edgeOverrides") ?: JSONArray()
            val overrides = (0 until overridesArr.length()).map { i ->
                val o = overridesArr.getJSONObject(i)
                EdgeOverride(
                    from = o.getString("from"),
                    to = o.getString("to"),
                    severity = o.optString("severity", "closed"),
                    penaltyM = o.optDouble("penaltyM", 25.0),
                    title = o.optString("title", "")
                )
            }

            val emergencyRaw = inst.optString("emergencyPhone", "").trim()

            return PortalVenueConfig(
                institutionId = inst.getString("id"),
                institutionName = inst.getString("name"),
                institutionCategory = inst.optString("category", ""),
                emergencyPhone = emergencyRaw.ifBlank { null },
                buildingId = bldg.getString("id"),
                buildingName = bldg.getString("name"),
                major = bldg.optInt("major", 1),
                version = bldg.optInt("version", 1),
                updatedAt = bldg.optString("updatedAt", ""),
                rfConfig = RfConfig(
                    snapDistanceM = rfObj.optDouble("snapDistanceM", 3.0),
                    snapRssiMin = rfObj.optInt("snapRssiMin", -75),
                    hysteresisDb = rfObj.optInt("hysteresisDb", 6),
                    confirmationsNeeded = rfObj.optInt("confirmationsNeeded", 2),
                    floorTransitionPenaltyM = rfObj.optDouble("floorTransitionPenaltyM", 25.0)
                ),
                mapDoc = MapDoc.fromJsonObject(mapObj),
                liveStatus = LiveStatus(
                    disabledNodeIds = disabledIds,
                    edgeOverrides = overrides
                )
            )
        }
    }
}

data class PortalBuildingSummary(
    val id: String,
    val name: String,
    val major: Int,
    val version: Int
)

data class PortalInstitutionSummary(
    val id: String,
    val name: String,
    val category: String,
    val city: String,
    val uuid: String,
    val buildings: List<PortalBuildingSummary>
) {
    companion object {
        fun parseListJson(rawJson: String): List<PortalInstitutionSummary> {
            val root = JSONObject(rawJson)
            val arr = root.optJSONArray("institutions") ?: JSONArray()
            return (0 until arr.length()).map { i ->
                val obj = arr.getJSONObject(i)
                val bArr = obj.optJSONArray("buildings") ?: JSONArray()
                val buildings = (0 until bArr.length()).map { j ->
                    val b = bArr.getJSONObject(j)
                    PortalBuildingSummary(
                        id = b.getString("id"),
                        name = b.getString("name"),
                        major = b.optInt("major", 1),
                        version = b.optInt("version", 1)
                    )
                }
                PortalInstitutionSummary(
                    id = obj.getString("id"),
                    name = obj.getString("name"),
                    category = obj.optString("category", ""),
                    city = obj.optString("city", ""),
                    uuid = obj.getString("uuid"),
                    buildings = buildings
                )
            }
        }
    }
}
