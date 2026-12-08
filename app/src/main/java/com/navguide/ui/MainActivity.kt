package com.navguide.ui

import android.content.Intent
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.widget.Button
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.navguide.R
import com.navguide.ble.BlePermissions
import com.navguide.core.LiveStatus
import com.navguide.core.MapDoc
import com.navguide.core.MapNode
import com.navguide.core.PortalVenueConfig
import com.navguide.data.MapRepository
import com.navguide.data.PortalSyncClient
import com.navguide.data.Prefs
import com.navguide.guidance.HapticsImpl
import com.navguide.guidance.SpeakerTts
import com.navguide.sos.SosController
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : AppCompatActivity() {

    private lateinit var doc: MapDoc
    private var venueConfig: PortalVenueConfig? = null
    private var sseJob: Job? = null
    private lateinit var prefs: Prefs
    private lateinit var speaker: SpeakerTts
    private lateinit var sos: SosController

    private var selectedFloor: Int? = null
    private var selectedCategory: String = "ALL" // ALL, ROOMS, STAIRS, WASHROOM, EXITS

    private lateinit var tvMapName: TextView
    private lateinit var llFloorChips: LinearLayout
    private val floorChipViews = mutableListOf<Pair<Int?, TextView>>()

    private lateinit var chipCatAll: TextView
    private lateinit var chipCatRooms: TextView
    private lateinit var chipCatStairs: TextView
    private lateinit var chipCatWashroom: TextView
    private lateinit var chipCatExits: TextView

    private lateinit var llDestinations: LinearLayout
    private lateinit var tvResultsCount: TextView
    private lateinit var tvEmptyNotice: TextView

    private val volumeDownTimes = mutableListOf<Long>()

    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        prefs = Prefs(this)
        speaker = SpeakerTts(this).also { it.speed = prefs.ttsSpeed }
        sos = SosController(this, speaker, HapticsImpl(this))

        tvMapName = findViewById(R.id.tvMapName)
        llFloorChips = findViewById(R.id.llFloorChips)

        chipCatAll = findViewById(R.id.chipCatAll)
        chipCatRooms = findViewById(R.id.chipCatRooms)
        chipCatStairs = findViewById(R.id.chipCatStairs)
        chipCatWashroom = findViewById(R.id.chipCatWashroom)
        chipCatExits = findViewById(R.id.chipCatExits)

        llDestinations = findViewById(R.id.llDestinations)
        tvResultsCount = findViewById(R.id.tvResultsCount)
        tvEmptyNotice = findViewById(R.id.tvEmptyNotice)

        setupCategoryFilters()

        findViewById<ImageButton>(R.id.btnSyncVenue).setOnClickListener {
            openVenueSyncDialog()
        }
        findViewById<ImageButton>(R.id.btnSettings).setOnClickListener {
            startActivity(Intent(this, SettingsActivity::class.java))
        }
        findViewById<Button>(R.id.btnBeaconMode).setOnClickListener {
            startActivity(Intent(this, BeaconModeActivity::class.java))
        }
        findViewById<Button>(R.id.btnSos).setOnLongClickListener {
            triggerSosWithFallback()
            true
        }

        reloadFromCacheAndRender()
        ensurePermissions()
    }

    override fun onResume() {
        super.onResume()
        speaker.speed = prefs.ttsSpeed
        reloadFromCacheAndRender()
        syncActiveVenueInBackground()
        startLiveEventStream()
    }

    override fun onPause() {
        super.onPause()
        sseJob?.cancel()
        sseJob = null
    }

    private fun startLiveEventStream() {
        sseJob?.cancel()
        val uuid = prefs.activeUuid ?: return
        sseJob = lifecycleScope.launch {
            PortalSyncClient.subscribeFacilityEvents(prefs.portalUrl, uuid, prefs.activeMajor) {
                withContext(Dispatchers.Main) {
                    syncActiveVenueInBackground()
                }
            }
        }
    }

    private fun triggerSosWithFallback() {
        val contact = prefs.emergencyContact ?: venueConfig?.emergencyPhone
        sos.trigger(contact, null)
    }

    private fun reloadFromCacheAndRender() {
        venueConfig = MapRepository.loadVenueConfig(this)
        doc = venueConfig?.mapDoc ?: MapRepository.load(this)
        tvMapName.text = venueConfig?.let {
            "${it.displayTitle} · v${it.version}"
        } ?: doc.name

        val availableFloors = doc.nodes.map { it.floor }.distinct().sorted()
        if (selectedFloor != null && selectedFloor !in availableFloors) {
            selectedFloor = availableFloors.firstOrNull()
        } else if (selectedFloor == null && availableFloors.size > 1 && availableFloors.contains(7)) {
            selectedFloor = 7
        }

        buildDynamicFloorChips(availableFloors)
        renderDestinations()
    }

    private fun syncActiveVenueInBackground() {
        val targetUuid = prefs.activeUuid
        if (targetUuid == null) {
            // Fresh install: if an institution is already registered on the connected portal, auto-load it
            lifecycleScope.launch {
                try {
                    val list = PortalSyncClient.fetchInstitutions(prefs.portalUrl)
                    val firstInst = list.firstOrNull() ?: return@launch
                    val firstBldg = firstInst.buildings.firstOrNull() ?: return@launch
                    val res = PortalSyncClient.discoverAndCache(
                        this@MainActivity,
                        prefs.portalUrl,
                        firstInst.uuid,
                        firstBldg.major
                    )
                    selectedFloor = null
                    reloadFromCacheAndRender()
                    startLiveEventStream()
                    speaker.speak("Loaded ${res.config.displayTitle}.")
                } catch (_: Exception) {
                    // Offline or portal unreachable — stay on bundled demo map
                }
            }
            return
        }
        lifecycleScope.launch {
            try {
                val res = PortalSyncClient.discoverAndCache(
                    this@MainActivity,
                    prefs.portalUrl,
                    targetUuid,
                    prefs.activeMajor
                )
                if (res.changed) {
                    reloadFromCacheAndRender()
                    speaker.speak("Updated map for ${res.config.buildingName}.")
                }
            } catch (_: Exception) {
                // Offline-first: ignore portal unreachable errors
            }
        }
    }

    private fun openVenueSyncDialog() {
        speaker.speak("Checking Institution Portal.")
        lifecycleScope.launch {
            try {
                val list = PortalSyncClient.fetchInstitutions(prefs.portalUrl)
                if (list.isEmpty()) {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("Institution Portal")
                        .setMessage("No institutions registered at ${prefs.portalUrl} yet.")
                        .setPositiveButton(R.string.ok, null)
                        .show()
                    return@launch
                }
                val items = mutableListOf<Triple<String, String, Int>>()
                list.forEach { inst ->
                    inst.buildings.forEach { b ->
                        items.add(Triple("${inst.name} — ${b.name}", inst.uuid, b.major))
                    }
                }
                val labels = items.map { it.first }.toTypedArray()
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Choose Institution Building")
                    .setItems(labels) { _, which ->
                        val chosen = items[which]
                        lifecycleScope.launch {
                            try {
                                val res = PortalSyncClient.discoverAndCache(
                                    this@MainActivity,
                                    prefs.portalUrl,
                                    chosen.second,
                                    chosen.third
                                )
                                selectedFloor = null
                                reloadFromCacheAndRender()
                                speaker.speak("Loaded ${res.config.displayTitle}.")
                            } catch (e: Exception) {
                                speaker.speak("Failed to load building map.")
                            }
                        }
                    }
                    .setNeutralButton(R.string.btn_reset_bundled) { _, _ ->
                        MapRepository.clearPortalCache(this@MainActivity)
                        selectedFloor = null
                        reloadFromCacheAndRender()
                        speaker.speak("Switched to bundled offline map.")
                    }
                    .setNegativeButton(R.string.cancel, null)
                    .show()
            } catch (e: Exception) {
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Portal Offline")
                    .setMessage("Could not reach ${prefs.portalUrl}.\n\nChange the Portal Server URL in Settings if your server runs on another IP.")
                    .setPositiveButton(R.string.ok, null)
                    .show()
            }
        }
    }

    private fun buildDynamicFloorChips(floors: List<Int>) {
        llFloorChips.removeAllViews()
        floorChipViews.clear()

        fun addChip(floorVal: Int?, label: String) {
            val chip = TextView(this).apply {
                text = label
                textSize = 14f
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                setPadding(dp(16), dp(8), dp(16), dp(8))
                isClickable = true
                isFocusable = true
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(8) }
                setOnClickListener {
                    selectedFloor = floorVal
                    updateFloorChipsUI()
                    renderDestinations()
                    announceFilter(if (floorVal == null) "Showing all floors" else "$label selected")
                }
            }
            floorChipViews.add(floorVal to chip)
            llFloorChips.addView(chip)
        }

        addChip(null, "All Floors")
        floors.forEach { f ->
            addChip(f, floorLabelFor(f))
        }
        updateFloorChipsUI()
    }

    private fun floorLabelFor(floor: Int): String = when (floor) {
        0 -> "Ground (F0)"
        1 -> "Floor 1 (F1)"
        else -> if (floor < 0) "Basement B${-floor}" else "Floor $floor (F$floor)"
    }

    private fun updateFloorChipsUI() {
        floorChipViews.forEach { (floorVal, chip) ->
            setChipState(chip, selectedFloor == floorVal)
        }
    }

    private fun setupCategoryFilters() {
        chipCatAll.setOnClickListener {
            selectedCategory = "ALL"
            updateCategoryChipsUI()
            renderDestinations()
            announceFilter("All categories")
        }
        chipCatRooms.setOnClickListener {
            selectedCategory = "ROOMS"
            updateCategoryChipsUI()
            renderDestinations()
            announceFilter("Rooms and Labs")
        }
        chipCatStairs.setOnClickListener {
            selectedCategory = "STAIRS"
            updateCategoryChipsUI()
            renderDestinations()
            announceFilter("Staircases and Elevators")
        }
        chipCatWashroom.setOnClickListener {
            selectedCategory = "WASHROOM"
            updateCategoryChipsUI()
            renderDestinations()
            announceFilter("Washrooms")
        }
        chipCatExits.setOnClickListener {
            selectedCategory = "EXITS"
            updateCategoryChipsUI()
            renderDestinations()
            announceFilter("Emergency Exits")
        }
        updateCategoryChipsUI()
    }

    private fun updateCategoryChipsUI() {
        setChipState(chipCatAll, selectedCategory == "ALL")
        setChipState(chipCatRooms, selectedCategory == "ROOMS")
        setChipState(chipCatStairs, selectedCategory == "STAIRS")
        setChipState(chipCatWashroom, selectedCategory == "WASHROOM")
        setChipState(chipCatExits, selectedCategory == "EXITS")
    }

    private fun setChipState(chip: TextView, isSelected: Boolean) {
        if (isSelected) {
            chip.setBackgroundResource(R.drawable.bg_chip_selected)
            chip.setTextColor(ContextCompat.getColor(this, R.color.text_on_accent))
        } else {
            chip.setBackgroundResource(R.drawable.bg_chip_unselected)
            chip.setTextColor(ContextCompat.getColor(this, R.color.text_primary))
        }
    }

    private fun announceFilter(message: String) {
        speaker.speak(message)
    }

    private fun renderDestinations() {
        llDestinations.removeAllViews()

        var list = doc.destinationNodes

        if (selectedFloor != null) {
            list = list.filter { it.floor == selectedFloor }
        }

        list = when (selectedCategory) {
            "ROOMS" -> list.filter { it.type == "room" && !isWashroom(it) }
            "STAIRS" -> list.filter { it.type == "stairs" || it.type == "elevator" }
            "WASHROOM" -> list.filter { isWashroom(it) }
            "EXITS" -> list.filter { it.type == "exit" || it.type == "entrance" }
            else -> list
        }

        val floorLabel = selectedFloor?.let { floorLabelFor(it) } ?: "All Floors"
        tvResultsCount.text = "Showing ${list.size} places · $floorLabel"

        val disabledIds = venueConfig?.liveStatus?.disabledNodeIds ?: emptySet()

        if (list.isEmpty()) {
            tvEmptyNotice.visibility = View.VISIBLE
        } else {
            tvEmptyNotice.visibility = View.GONE
            list.sortedWith(compareBy({ it.floor }, { it.name })).forEach { node ->
                addDestinationRow(llDestinations, node, node.id in disabledIds)
            }
        }
    }

    private fun isWashroom(node: MapNode): Boolean =
        node.name.contains("toilet", ignoreCase = true) ||
            node.name.contains("washroom", ignoreCase = true) ||
            node.name.contains("restroom", ignoreCase = true)

    private fun addDestinationRow(parent: LinearLayout, node: MapNode, isClosed: Boolean) {
        val row = layoutInflater.inflate(R.layout.row_destination, parent, false)
        row.findViewById<ImageView>(R.id.ivIcon).setImageResource(iconFor(node))
        row.findViewById<TextView>(R.id.tvName).text =
            if (isClosed) "${node.name} (Closed)" else node.name

        val typeText = if (isWashroom(node)) "Washroom" else typeLabel(node.type)
        row.findViewById<TextView>(R.id.tvType).text =
            if (isClosed) "Floor ${node.floor} · Temporarily Closed" else "Floor ${node.floor} · $typeText"

        val spokenDescription = if (isClosed) {
            "${node.name}, Floor ${node.floor}, currently closed."
        } else {
            "${node.name}, Floor ${node.floor}, $typeText. Tap to navigate."
        }
        row.contentDescription = spokenDescription

        row.setOnClickListener {
            if (isClosed) {
                speaker.speak("${node.name} is temporarily closed by the facility.")
                return@setOnClickListener
            }
            startActivity(
                Intent(this, NavigationActivity::class.java)
                    .putExtra(NavigationActivity.EXTRA_DEST, node.id)
            )
        }
        parent.addView(row)
    }

    private fun iconFor(node: MapNode): Int = when {
        isWashroom(node) -> R.drawable.ic_wc
        node.type == "entrance" -> R.drawable.ic_entrance
        node.type == "exit" -> R.drawable.ic_exit
        node.type == "stairs" -> R.drawable.ic_stairs
        node.type == "elevator" -> R.drawable.ic_elevator
        else -> R.drawable.ic_room
    }

    private fun typeLabel(type: String): String = when (type) {
        "entrance" -> getString(R.string.type_entrance)
        "exit" -> getString(R.string.type_exit)
        "stairs" -> getString(R.string.type_stairs)
        "elevator" -> getString(R.string.type_elevator)
        else -> getString(R.string.type_room)
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun ensurePermissions() {
        if (BlePermissions.hasAll(this)) return
        AlertDialog.Builder(this)
            .setTitle(R.string.perm_title)
            .setMessage(R.string.perm_rationale)
            .setPositiveButton(R.string.btn_grant) { _, _ ->
                permissionLauncher.launch(BlePermissions.required())
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_VOLUME_DOWN && event?.repeatCount == 0) {
            val now = System.currentTimeMillis()
            volumeDownTimes.add(now)
            volumeDownTimes.removeAll { now - it > 1500 }
            if (volumeDownTimes.size >= 3) {
                volumeDownTimes.clear()
                triggerSosWithFallback()
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onDestroy() {
        super.onDestroy()
        sos.stopAlarm()
        speaker.shutdown()
    }
}
