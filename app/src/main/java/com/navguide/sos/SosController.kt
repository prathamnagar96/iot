package com.navguide.sos

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Handler
import android.os.Looper
import android.telephony.SmsManager
import androidx.core.content.ContextCompat
import com.navguide.R
import com.navguide.ble.IBeaconReading
import com.navguide.data.MapRepository
import com.navguide.data.PortalSyncClient
import com.navguide.data.Prefs
import com.navguide.guidance.HapticPattern
import com.navguide.guidance.Haptics
import com.navguide.guidance.Speaker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Hybrid SOS: local loud alarm + SMS fallback + Cloud Security Console escalation.
 */
class SosController(
    private val context: Context,
    private val speaker: Speaker,
    private val haptics: Haptics
) {
    private var ringtone: Ringtone? = null
    private val handler = Handler(Looper.getMainLooper())
    private val cloudScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    fun trigger(
        contact: String?,
        locationName: String?,
        nodeId: String? = null,
        floor: Int? = null,
        nearbyBeacons: List<IBeaconReading> = emptyList()
    ) {
        // Always attempt cloud security escalation when portal URL + UUID exist
        val cloudTriggered = escalateToCloud(nodeId, locationName, floor, nearbyBeacons)

        if (contact.isNullOrBlank()) {
            speaker.speak(
                if (cloudTriggered) "SOS activated. Alerted building security via cloud."
                else context.getString(R.string.sos_no_contact)
            )
            haptics.play(HapticPattern.SOS_ALARM)
            playAlarm()
            return
        }
        speaker.speak(context.getString(R.string.sos_triggered))
        haptics.play(HapticPattern.SOS_ALARM)
        playAlarm()
        sendSms(contact, locationName)
    }

    private fun escalateToCloud(
        nodeId: String?,
        locationName: String?,
        floor: Int?,
        nearbyBeacons: List<IBeaconReading>
    ): Boolean {
        val prefs = Prefs(context)
        val venueCfg = MapRepository.loadVenueConfig(context)
        val uuid = venueCfg?.mapDoc?.uuid ?: prefs.activeUuid ?: return false
        val major = venueCfg?.major ?: prefs.activeMajor
        val batteryPct = try {
            val bm = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
            bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)?.takeIf { it in 0..100 }
        } catch (_: Exception) {
            null
        }
        cloudScope.launch {
            PortalSyncClient.sendSosAlert(
                baseUrl = prefs.portalUrl,
                uuid = uuid,
                major = major,
                nodeId = nodeId,
                nodeName = locationName,
                floor = floor,
                nearbyBeacons = nearbyBeacons,
                batteryPct = batteryPct
            )
        }
        return true
    }

    private fun playAlarm() {
        try {
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ringtone = RingtoneManager.getRingtone(context, uri)
            ringtone?.play()
            handler.postDelayed({ stopAlarm() }, 30_000)
        } catch (_: Exception) {
        }
    }

    fun stopAlarm() {
        try { ringtone?.stop() } catch (_: Exception) { }
        ringtone = null
    }

    private fun sendSms(contact: String, locationName: String?) {
        val where = if (locationName.isNullOrBlank()) "somewhere in the building" else "near $locationName"
        val message = "EMERGENCY: A NavGuide user needs help $where. Please respond immediately."

        val canSendSilently = ContextCompat.checkSelfPermission(context, Manifest.permission.SEND_SMS) ==
            PackageManager.PERMISSION_GRANTED

        if (canSendSilently) {
            try {
                val sms = context.getSystemService(SmsManager::class.java)
                sms?.sendTextMessage(contact, null, message, null, null)
                return
            } catch (_: Exception) {
                // fall through to the Messages-app fallback
            }
        }
        openMessagingApp(contact, message)
    }

    private fun openMessagingApp(contact: String, message: String) {
        try {
            val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$contact")).apply {
                putExtra("sms_body", message)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            speaker.speak(context.getString(R.string.sos_opening_sms))
        } catch (_: Exception) {
            speaker.speak(context.getString(R.string.sos_could_not_open_sms))
        }
    }
}
