package com.navguide.data

import android.content.Context
import com.navguide.core.MapDoc
import com.navguide.core.PortalVenueConfig
import java.io.File

/**
 * Cache-first map repository:
 *  1. Loads the latest building config synced from the Institution Portal (cached locally so it works offline).
 *  2. Falls back to the bundled offline asset (demo_map.json) if no portal map has been synced yet.
 */
object MapRepository {

    private const val CACHE_FILE_NAME = "portal_venue_config.json"

    private fun cacheFile(context: Context): File = File(context.filesDir, CACHE_FILE_NAME)

    fun loadVenueConfig(context: Context): PortalVenueConfig? {
        val file = cacheFile(context)
        if (!file.exists()) return null
        return try {
            PortalVenueConfig.parseDiscoveryJson(file.readText())
        } catch (_: Exception) {
            null
        }
    }

    fun load(context: Context): MapDoc {
        loadVenueConfig(context)?.let { return it.mapDoc }
        val text = context.assets.open("demo_map.json").bufferedReader().use { it.readText() }
        return MapDoc.parse(text)
    }

    fun saveDiscoveryPayload(context: Context, rawJson: String): PortalVenueConfig {
        val parsed = PortalVenueConfig.parseDiscoveryJson(rawJson)
        cacheFile(context).writeText(rawJson)
        Prefs(context).apply {
            activeUuid = parsed.mapDoc.uuid
            activeMajor = parsed.major
            lastSyncStamp = "${parsed.buildingId}:v${parsed.version}:${parsed.updatedAt}"
        }
        return parsed
    }

    fun clearPortalCache(context: Context) {
        val file = cacheFile(context)
        if (file.exists()) file.delete()
        Prefs(context).apply {
            activeUuid = null
            activeMajor = 1
            lastSyncStamp = null
        }
    }
}
