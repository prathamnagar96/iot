package com.navguide.data

import android.content.Context
import android.content.SharedPreferences

class Prefs(context: Context) {
    private val p: SharedPreferences = context.getSharedPreferences("navguide_prefs", Context.MODE_PRIVATE)

    var emergencyContact: String?
        get() = p.getString("emergency_contact", null)
        set(value) = p.edit().putString("emergency_contact", value).apply()

    var strideM: Float
        get() = p.getFloat("stride_m", 0.7f)
        set(value) = p.edit().putFloat("stride_m", value).apply()

    var ttsSpeed: Float
        get() = p.getFloat("tts_speed", 1.0f)
        set(value) = p.edit().putFloat("tts_speed", value).apply()

    var portalUrl: String
        get() = p.getString("portal_url", DEFAULT_PORTAL_URL) ?: DEFAULT_PORTAL_URL
        set(value) = p.edit().putString("portal_url", value.trim().trimEnd('/').ifBlank { DEFAULT_PORTAL_URL }).apply()

    var activeUuid: String?
        get() = p.getString("active_uuid", null)
        set(value) = p.edit().putString("active_uuid", value).apply()

    var activeMajor: Int
        get() = p.getInt("active_major", 1)
        set(value) = p.edit().putInt("active_major", value).apply()

    var lastSyncStamp: String?
        get() = p.getString("last_sync_stamp", null)
        set(value) = p.edit().putString("last_sync_stamp", value).apply()

    companion object {
        const val DEFAULT_PORTAL_URL = "http://10.0.2.2:4000"
    }
}
