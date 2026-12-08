package com.navguide.ui

import android.bluetooth.BluetoothManager
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.WindowManager
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.Spinner
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.navguide.R
import com.navguide.ble.BeaconBus
import com.navguide.ble.BleScannerService
import com.navguide.ble.IBeaconReading
import com.navguide.core.LiveStatus
import com.navguide.core.MapDoc
import com.navguide.core.PortalVenueConfig
import com.navguide.core.RfConfig
import com.navguide.data.MapRepository
import com.navguide.data.PortalSyncClient
import com.navguide.data.Prefs
import com.navguide.data.TelemetryItem
import com.navguide.guidance.HapticsImpl
import com.navguide.guidance.NavigationSession
import com.navguide.guidance.SpeakerTts
import com.navguide.positioning.StepDetector
import com.navguide.sos.SosController
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class NavigationActivity : AppCompatActivity(), SensorEventListener {

    companion object {
        const val EXTRA_DEST = "extra_dest"
        private const val AUTO_WALK_INTERVAL_MS = 450L
        private const val FALLBACK_SYNC_INTERVAL_MS = 30_000L
        private const val TELEMETRY_FLUSH_MS = 15_000L
    }

    private lateinit var session: NavigationSession
    private lateinit var speaker: SpeakerTts
    private lateinit var prefs: Prefs
    private lateinit var sos: SosController
    private lateinit var doc: MapDoc
    private var venueConfig: PortalVenueConfig? = null
    private val stepDetector = StepDetector()
    private lateinit var sensorManager: SensorManager
    private lateinit var tvInstruction: TextView
    private lateinit var tvLocation: TextView
    private lateinit var tvBluetooth: TextView

    private val autoWalkHandler = Handler(Looper.getMainLooper())
    private var autoWalking = false
    private val attemptedAutoDiscoveryKeys = mutableSetOf<String>()
    private val recentReadings = LinkedHashMap<Int, IBeaconReading>()
    private val telemetryBuffer = mutableListOf<TelemetryItem>()
    private val lastTelemetryByMinor = mutableMapOf<Int, Long>()
    private val volumeDownTimes = mutableListOf<Long>()
    private var destIdGlobal: String = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_navigation)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        venueConfig = MapRepository.loadVenueConfig(this)
        doc = venueConfig?.mapDoc ?: MapRepository.load(this)
        prefs = Prefs(this)
        speaker = SpeakerTts(this).also { it.speed = prefs.ttsSpeed }
        val haptics = HapticsImpl(this)
        sos = SosController(this, speaker, haptics)
        tvInstruction = findViewById(R.id.tvInstruction)
        tvLocation = findViewById(R.id.tvLocation)
        tvBluetooth = findViewById(R.id.tvBluetooth)

        val destId = intent.getStringExtra(EXTRA_DEST)
        if (destId == null) {
            finish()
            return
        }
        destIdGlobal = destId

        session = NavigationSession(
            doc = doc,
            strideM = prefs.strideM.toDouble(),
            speaker = speaker,
            haptics = haptics,
            onStatus = { text ->
                runOnUiThread {
                    tvInstruction.text = text
                    tvLocation.text = "Near: " + (session.currentLocationName ?: "unknown")
                    recordNodeTelemetryIfSnapped()
                }
            },
            onArrived = {
                telemetryBuffer.add(
                    TelemetryItem(
                        type = "navigation_complete",
                        nodeId = session.currentNodeId,
                        destId = destIdGlobal
                    )
                )
                flushTelemetryAsync()
                runOnUiThread { stopAutoWalk() }
            },
            rfConfig = venueConfig?.rfConfig ?: RfConfig(),
            liveStatus = venueConfig?.liveStatus ?: LiveStatus(),
            onOffRoute = { offNodeId ->
                telemetryBuffer.add(
                    TelemetryItem(type = "off_route", nodeId = offNodeId)
                )
            }
        )

        (findViewById<TextView>(R.id.tvRouteTo)).text = "Destination: " + (doc.nodeById[destId]?.name ?: "")

        findViewById<Button>(R.id.btnRepeat).setOnClickListener { session.repeatLastInstruction() }
        findViewById<Button>(R.id.btnStop).setOnClickListener {
            stopAutoWalk()
            session.stop()
            flushTelemetryAsync()
            finish()
        }

        // Demo controls: simulate beacons and walking on one phone (no hardware needed).
        val simNodes = doc.nodes.sortedBy { it.name }
        val spinner = findViewById<Spinner>(R.id.spSimNode)
        spinner.adapter = ArrayAdapter(
            this,
            android.R.layout.simple_spinner_dropdown_item,
            simNodes.map { doc.displayName(it) }
        )
        findViewById<Button>(R.id.btnSimHop).setOnClickListener {
            val idx = spinner.selectedItemPosition
            if (idx in simNodes.indices) {
                session.onNodeHop(simNodes[idx].id)
            }
        }
        findViewById<Button>(R.id.btnSimSteps).setOnClickListener {
            repeat(10) { session.onStep() }
        }
        findViewById<Button>(R.id.btnAutoWalk).setOnClickListener {
            if (autoWalking) stopAutoWalk() else startAutoWalk()
        }

        lifecycleScope.launch {
            BeaconBus.readings.collect { r ->
                if (!r.uuid.equals(doc.uuid, ignoreCase = true)) {
                    val key = "${r.uuid.uppercase()}:${r.major}"
                    if (attemptedAutoDiscoveryKeys.add(key)) {
                        try {
                            val syncRes = PortalSyncClient.discoverAndCache(
                                this@NavigationActivity,
                                prefs.portalUrl,
                                r.uuid,
                                r.major
                            )
                            speaker.speak("Detected ${syncRes.config.displayTitle}. Please re-select your destination on the home screen.")
                        } catch (_: Exception) {
                            // Ignore third-party iBeacons not registered on portal
                        }
                    }
                } else {
                    recentReadings[r.minor] = r
                    val now = System.currentTimeMillis()
                    if (now - (lastTelemetryByMinor[r.minor] ?: 0L) >= 10_000L) {
                        lastTelemetryByMinor[r.minor] = now
                        telemetryBuffer.add(
                            TelemetryItem(type = "beacon_seen", minor = r.minor, rssi = r.rssi)
                        )
                    }
                    session.onReading(r)
                }
            }
        }

        val activeUuid = prefs.activeUuid ?: doc.uuid
        val activeMajor = venueConfig?.major ?: prefs.activeMajor

        // Real-time SSE listener for instant portal facility updates (<1s)
        lifecycleScope.launch {
            PortalSyncClient.subscribeFacilityEvents(prefs.portalUrl, activeUuid, activeMajor) {
                pullPortalLiveStatus(activeUuid, activeMajor)
            }
        }

        // Fallback periodic sync + telemetry batch flush
        lifecycleScope.launch {
            while (isActive) {
                delay(TELEMETRY_FLUSH_MS)
                flushTelemetryAsync()
            }
        }
        lifecycleScope.launch {
            while (isActive) {
                delay(FALLBACK_SYNC_INTERVAL_MS)
                pullPortalLiveStatus(activeUuid, activeMajor)
            }
        }

        session.start(destId)
        if (session.currentLocationName == null) {
            tvInstruction.text = getString(R.string.nav_waiting_hint)
        }
        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager
        BleScannerService.start(this)
    }

    private suspend fun pullPortalLiveStatus(uuid: String, major: Int) {
        try {
            val syncRes = PortalSyncClient.discoverAndCache(
                this@NavigationActivity,
                prefs.portalUrl,
                uuid,
                major
            )
            if (syncRes.changed) {
                venueConfig = syncRes.config
                doc = syncRes.config.mapDoc
                runOnUiThread {
                    session.updateVenueConfig(
                        syncRes.config.mapDoc,
                        syncRes.config.rfConfig,
                        syncRes.config.liveStatus
                    )
                }
            }
        } catch (_: Exception) {
            // Keep navigating offline silently if portal is unreachable
        }
    }

    private fun recordNodeTelemetryIfSnapped() {
        val nodeId = session.currentNodeId ?: return
        val minor = doc.nodeById[nodeId]?.beaconMinor ?: return
        val now = System.currentTimeMillis()
        if (now - (lastTelemetryByMinor[minor] ?: 0L) >= 10_000L) {
            lastTelemetryByMinor[minor] = now
            telemetryBuffer.add(TelemetryItem(type = "beacon_seen", minor = minor, rssi = -62, nodeId = nodeId))
        }
    }

    private fun flushTelemetryAsync() {
        if (telemetryBuffer.isEmpty()) return
        val batch = telemetryBuffer.toList()
        telemetryBuffer.clear()
        val uuid = prefs.activeUuid ?: doc.uuid
        val major = venueConfig?.major ?: prefs.activeMajor
        lifecycleScope.launch {
            PortalSyncClient.sendTelemetryBatch(prefs.portalUrl, uuid, major, batch)
        }
    }

    /** Demo: walks the whole route automatically, ticking real guidance logic at a human pace. */
    private fun startAutoWalk() {
        if (!session.startAutoTour()) return
        autoWalking = true
        val btn = findViewById<Button>(R.id.btnAutoWalk)
        btn.text = getString(R.string.btn_auto_walk_stop)
        autoWalkHandler.post(object : Runnable {
            override fun run() {
                if (!autoWalking) return
                if (!session.active) {
                    stopAutoWalk()
                    return
                }
                session.demoTick()
                autoWalkHandler.postDelayed(this, AUTO_WALK_INTERVAL_MS)
            }
        })
    }

    private fun stopAutoWalk() {
        autoWalking = false
        autoWalkHandler.removeCallbacksAndMessages(null)
        runOnUiThread {
            findViewById<Button>(R.id.btnAutoWalk).text = getString(R.string.btn_auto_walk)
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_VOLUME_DOWN && event?.repeatCount == 0) {
            val now = System.currentTimeMillis()
            volumeDownTimes.add(now)
            volumeDownTimes.removeAll { now - it > 1500 }
            if (volumeDownTimes.size >= 3) {
                volumeDownTimes.clear()
                val contact = prefs.emergencyContact ?: venueConfig?.emergencyPhone
                sos.trigger(
                    contact = contact,
                    locationName = session.currentLocationName,
                    nodeId = session.currentNodeId,
                    floor = session.currentFloor,
                    nearbyBeacons = recentReadings.values.sortedByDescending { it.rssi }
                )
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onResume() {
        super.onResume()
        sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let {
            sensorManager.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME)
        }
        val adapter = (getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
        tvBluetooth.text = when {
            adapter == null -> "Bluetooth: not available on this device"
            !adapter.isEnabled -> "Bluetooth: OFF — turn it on to detect real beacons"
            else -> "Bluetooth: on — scanning for beacons"
        }
    }

    override fun onPause() {
        super.onPause()
        sensorManager.unregisterListener(this)
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (event.sensor.type == Sensor.TYPE_ACCELEROMETER) {
            val stepped = stepDetector.onSample(
                event.values[0].toDouble(),
                event.values[1].toDouble(),
                event.values[2].toDouble(),
                System.currentTimeMillis()
            )
            if (stepped) session.onStep()
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) { }

    override fun onDestroy() {
        super.onDestroy()
        stopAutoWalk()
        flushTelemetryAsync()
        session.stop()
        sos.stopAlarm()
        speaker.shutdown()
        BleScannerService.stop(this)
    }
}
