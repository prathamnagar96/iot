package com.navguide.ui

import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.RadioGroup
import android.widget.SeekBar
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.navguide.R
import com.navguide.ble.BlePermissions
import com.navguide.data.MapRepository
import com.navguide.data.PortalSyncClient
import com.navguide.data.Prefs
import com.navguide.guidance.HapticPattern
import com.navguide.guidance.HapticsImpl
import com.navguide.guidance.SpeakerTts
import kotlinx.coroutines.launch

class SettingsActivity : AppCompatActivity() {

    private lateinit var prefs: Prefs
    private lateinit var speaker: SpeakerTts
    private lateinit var haptics: HapticsImpl
    private lateinit var tvSmsStatus: TextView
    private lateinit var tvVenueStatus: TextView
    private lateinit var etPortalUrl: EditText

    private val smsPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            updateSmsStatus()
            speaker.speak(getString(if (granted) R.string.settings_sms_on else R.string.settings_sms_denied))
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_settings)
        prefs = Prefs(this)
        speaker = SpeakerTts(this)
        haptics = HapticsImpl(this)

        etPortalUrl = findViewById(R.id.etPortalUrl)
        etPortalUrl.setText(prefs.portalUrl)
        tvVenueStatus = findViewById(R.id.tvVenueStatus)
        updateVenueStatus()

        findViewById<Button>(R.id.btnBrowseInstitutions).setOnClickListener {
            prefs.portalUrl = etPortalUrl.text.toString()
            browseAndSyncInstitutions()
        }

        findViewById<Button>(R.id.btnRefreshVenue).setOnClickListener {
            prefs.portalUrl = etPortalUrl.text.toString()
            refreshCurrentVenue()
        }

        findViewById<Button>(R.id.btnTestPortal).setOnClickListener {
            prefs.portalUrl = etPortalUrl.text.toString()
            testCloudConnection()
        }

        val etContact = findViewById<EditText>(R.id.etContact)
        etContact.setText(prefs.emergencyContact ?: "")

        tvSmsStatus = findViewById(R.id.tvSmsStatus)
        updateSmsStatus()
        findViewById<Button>(R.id.btnEnableSms).setOnClickListener {
            if (BlePermissions.hasSms(this)) {
                updateSmsStatus()
                speaker.speak(getString(R.string.settings_sms_on))
            } else {
                smsPermissionLauncher.launch(android.Manifest.permission.SEND_SMS)
            }
        }

        val sbStride = findViewById<SeekBar>(R.id.sbStride)
        val tvStrideValue = findViewById<TextView>(R.id.tvStrideValue)
        sbStride.max = 40
        sbStride.progress = ((prefs.strideM - 0.5f) * 100).toInt().coerceIn(0, 40)

        fun strideValue(): Float = 0.5f + sbStride.progress / 100f
        fun updateStrideLabel() {
            tvStrideValue.text = String.format("%.2f m", strideValue())
        }
        updateStrideLabel()
        sbStride.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) =
                updateStrideLabel()
            override fun onStartTrackingTouch(seekBar: SeekBar?) { }
            override fun onStopTrackingTouch(seekBar: SeekBar?) { }
        })

        val rgSpeed = findViewById<RadioGroup>(R.id.rgSpeed)
        when {
            prefs.ttsSpeed < 0.95f -> rgSpeed.check(R.id.rbSlow)
            prefs.ttsSpeed > 1.05f -> rgSpeed.check(R.id.rbFast)
            else -> rgSpeed.check(R.id.rbNormal)
        }

        fun speedFromUi(): Float = when (rgSpeed.checkedRadioButtonId) {
            R.id.rbSlow -> 0.85f
            R.id.rbFast -> 1.15f
            else -> 1.0f
        }

        findViewById<Button>(R.id.btnTestVoice).setOnClickListener {
            speaker.speed = speedFromUi()
            speaker.speak("This is the NavGuide voice at the selected speed.")
        }
        findViewById<Button>(R.id.btnTestVibration).setOnClickListener {
            speaker.speak("Playing vibration patterns.")
            haptics.playSequence(
                listOf(HapticPattern.LEFT, HapticPattern.RIGHT, HapticPattern.STRAIGHT, HapticPattern.ARRIVAL)
            )
        }
        findViewById<Button>(R.id.btnSave).setOnClickListener {
            prefs.portalUrl = etPortalUrl.text.toString()
            prefs.emergencyContact = etContact.text.toString().trim().ifBlank { null }
            prefs.strideM = strideValue()
            prefs.ttsSpeed = speedFromUi()
            finish()
        }
    }

    private fun browseAndSyncInstitutions() {
        tvVenueStatus.text = "Contacting Institution Portal…"
        lifecycleScope.launch {
            try {
                val list = PortalSyncClient.fetchInstitutions(prefs.portalUrl)
                if (list.isEmpty()) {
                    tvVenueStatus.text = "No institutions registered on portal yet."
                    speaker.speak("No institutions registered on the portal yet.")
                    return@launch
                }
                val entries = mutableListOf<Triple<String, String, Int>>()
                list.forEach { inst ->
                    inst.buildings.forEach { bldg ->
                        entries.add(Triple("${inst.name} — ${bldg.name} (${inst.city.ifBlank { inst.category }})", inst.uuid, bldg.major))
                    }
                }
                val labels = entries.map { it.first }.toTypedArray()
                AlertDialog.Builder(this@SettingsActivity)
                    .setTitle("Select Institution Building")
                    .setItems(labels) { _, which ->
                        val chosen = entries[which]
                        syncSpecificVenue(chosen.second, chosen.third)
                    }
                    .setNeutralButton(R.string.btn_reset_bundled) { _, _ ->
                        MapRepository.clearPortalCache(this@SettingsActivity)
                        updateVenueStatus()
                        speaker.speak("Switched back to bundled offline map.")
                    }
                    .setNegativeButton(R.string.cancel, null)
                    .show()
            } catch (e: Exception) {
                tvVenueStatus.text = "Portal unreachable: ${e.message}"
                speaker.speak("Could not reach the Institution Portal.")
            }
        }
    }

    private fun refreshCurrentVenue() {
        val uuid = prefs.activeUuid ?: MapRepository.load(this).uuid
        syncSpecificVenue(uuid, prefs.activeMajor)
    }

    private fun syncSpecificVenue(uuid: String, major: Int) {
        tvVenueStatus.text = "Syncing map from portal…"
        lifecycleScope.launch {
            try {
                val result = PortalSyncClient.discoverAndCache(this@SettingsActivity, prefs.portalUrl, uuid, major)
                updateVenueStatus()
                val msg = "Synced ${result.config.displayTitle}, version ${result.config.version}, ${result.config.mapDoc.nodes.size} locations."
                speaker.speak(msg)
            } catch (e: Exception) {
                tvVenueStatus.text = "Sync failed: ${e.message}"
                speaker.speak("Map sync failed.")
            }
        }
    }

    private fun testCloudConnection() {
        tvVenueStatus.text = "Testing cloud connection…"
        lifecycleScope.launch {
            try {
                val status = PortalSyncClient.checkHealth(prefs.portalUrl)
                tvVenueStatus.text = status
                speaker.speak("Cloud portal connected.")
            } catch (e: Exception) {
                tvVenueStatus.text = "Connection failed: ${e.message}"
                speaker.speak("Could not reach the cloud portal.")
            }
        }
    }

    private fun updateVenueStatus() {
        val cfg = MapRepository.loadVenueConfig(this)
        tvVenueStatus.text = if (cfg == null) {
            "Active map: Bundled offline demo map"
        } else {
            "Synced: ${cfg.displayTitle} (v${cfg.version}, ${cfg.mapDoc.nodes.size} locations)"
        }
    }

    private fun updateSmsStatus() {
        tvSmsStatus.text = getString(
            if (BlePermissions.hasSms(this)) R.string.settings_sms_on else R.string.settings_sms_button_hint
        )
    }

    override fun onDestroy() {
        super.onDestroy()
        speaker.shutdown()
    }
}
