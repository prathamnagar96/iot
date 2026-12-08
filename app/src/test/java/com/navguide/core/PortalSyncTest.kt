package com.navguide.core

import com.navguide.guidance.HapticPattern
import com.navguide.guidance.Haptics
import com.navguide.guidance.NavigationSession
import com.navguide.guidance.Speaker
import com.navguide.routing.NavGraph
import com.navguide.routing.Router
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

private class TestSpeaker : Speaker {
    val spoken = mutableListOf<String>()
    override fun speak(text: String) { spoken.add(text) }
    override fun stop() { }
}

private class TestHaptics : Haptics {
    val patterns = mutableListOf<HapticPattern>()
    override fun play(pattern: HapticPattern) { patterns.add(pattern) }
}

class PortalSyncTest {

    private val discoverPayload = """
        {
          "institution": {
            "id": "inst_1",
            "name": "City General Hospital",
            "category": "Hospital / Medical Center",
            "city": "Pune",
            "emergencyPhone": "+919800000001",
            "uuid": "A1B2C3D4-E5F6-47A8-99B0-1234567890AB"
          },
          "building": {
            "id": "bldg_1",
            "name": "OPD Wing",
            "major": 2,
            "version": 4,
            "updatedAt": "2026-12-06T12:00:00.000Z"
          },
          "rfConfig": {
            "snapDistanceM": 2.5,
            "snapRssiMin": -72,
            "hysteresisDb": 5,
            "confirmationsNeeded": 2,
            "floorTransitionPenaltyM": 30.0
          },
          "mapDoc": {
            "schemaVersion": 1,
            "name": "City General Hospital — OPD Wing",
            "uuid": "A1B2C3D4-E5F6-47A8-99B0-1234567890AB",
            "floor": { "widthM": 50, "heightM": 35, "pxPerM": 20, "image": null },
            "nodes": [
              { "id": "lobby", "x": 2, "y": 10, "name": "Reception", "type": "entrance", "beaconMinor": 1, "floor": 1 },
              { "id": "lift1", "x": 10, "y": 10, "name": "Main Lift", "type": "elevator", "beaconMinor": 2, "floor": 1 },
              { "id": "stair1", "x": 10, "y": 20, "name": "East Stairs", "type": "stairs", "beaconMinor": 3, "floor": 1 },
              { "id": "lift2", "x": 10, "y": 10, "name": "Main Lift", "type": "elevator", "beaconMinor": 4, "floor": 2 },
              { "id": "stair2", "x": 10, "y": 20, "name": "East Stairs", "type": "stairs", "beaconMinor": 5, "floor": 2 },
              { "id": "lab", "x": 20, "y": 20, "name": "Radiology", "type": "room", "beaconMinor": 6, "floor": 2 }
            ],
            "edges": [
              { "from": "lobby", "to": "lift1", "m": 4 },
              { "from": "lobby", "to": "stair1", "m": 12 },
              { "from": "lift2", "to": "lab", "m": 6 },
              { "from": "stair2", "to": "lab", "m": 10 }
            ]
          },
          "liveStatus": {
            "disabledNodeIds": ["lift1"],
            "edgeOverrides": [
              { "from": "lobby", "to": "stair1", "severity": "caution", "penaltyM": 5, "title": "Crowded" }
            ]
          }
        }
    """.trimIndent()

    @Test
    fun `parses portal discovery payload with rfConfig, mapDoc, and liveStatus`() {
        val cfg = PortalVenueConfig.parseDiscoveryJson(discoverPayload)
        assertEquals("City General Hospital", cfg.institutionName)
        assertEquals("OPD Wing", cfg.buildingName)
        assertEquals(2, cfg.major)
        assertEquals(4, cfg.version)
        assertEquals("+919800000001", cfg.emergencyPhone)
        assertEquals(2.5, cfg.rfConfig.snapDistanceM, 0.01)
        assertEquals(-72, cfg.rfConfig.snapRssiMin)
        assertEquals(6, cfg.mapDoc.nodes.size)
        assertTrue(cfg.liveStatus.disabledNodeIds.contains("lift1"))
        assertEquals(1, cfg.liveStatus.edgeOverrides.size)
    }

    @Test
    fun `router avoids disabled elevator and takes stairs instead`() {
        val cfg = PortalVenueConfig.parseDiscoveryJson(discoverPayload)
        val graph = NavGraph(cfg.mapDoc, cfg.liveStatus, cfg.rfConfig.floorTransitionPenaltyM)
        val route = Router.findRoute(cfg.mapDoc, graph, "lobby", "lab")
        assertNotNull(route)
        assertFalse(route!!.contains("lift1"))
        assertTrue(route.contains("stair1"))
        assertTrue(route.contains("stair2"))
    }

    @Test
    fun `navigation session recalculates mid-walk when liveStatus closes an upcoming node`() {
        val cfg = PortalVenueConfig.parseDiscoveryJson(discoverPayload)
        val speaker = TestSpeaker()
        val haptics = TestHaptics()
        // Start with no closures: route goes via lift1
        val session = NavigationSession(
            doc = cfg.mapDoc,
            strideM = 0.7,
            speaker = speaker,
            haptics = haptics,
            rfConfig = cfg.rfConfig,
            liveStatus = LiveStatus()
        )
        session.onNodeHop("lobby")
        session.start("lab")
        speaker.spoken.clear()
        haptics.patterns.clear()

        // Portal pushes closure on lift1 mid-navigation
        session.updateLiveStatus(LiveStatus(disabledNodeIds = setOf("lift1")))
        assertTrue(speaker.spoken.any { it.contains("Facility status updated", ignoreCase = true) })
        assertTrue(haptics.patterns.contains(HapticPattern.OFF_ROUTE))
    }

    @Test
    fun `off-route callback fires for cloud hotspot telemetry`() {
        val cfg = PortalVenueConfig.parseDiscoveryJson(discoverPayload)
        val offRouteNodes = mutableListOf<String>()
        val session = NavigationSession(
            doc = cfg.mapDoc,
            strideM = 0.7,
            speaker = TestSpeaker(),
            haptics = TestHaptics(),
            onOffRoute = { offRouteNodes.add(it) }
        )
        session.onNodeHop("lobby")
        session.start("lift1")
        // Snap to stair1 which is off the lobby -> lift1 route
        session.onNodeHop("stair1")
        assertEquals(listOf("stair1"), offRouteNodes)
    }

    @Test
    fun `parses institutions directory list`() {
        val listJson = """
            {
              "institutions": [
                {
                  "id": "inst_1",
                  "name": "City General Hospital",
                  "category": "Hospital / Medical Center",
                  "city": "Pune",
                  "uuid": "A1B2C3D4-E5F6-47A8-99B0-1234567890AB",
                  "buildings": [
                    { "id": "bldg_1", "name": "OPD Wing", "major": 2, "version": 4 }
                  ]
                }
              ]
            }
        """.trimIndent()
        val list = PortalInstitutionSummary.parseListJson(listJson)
        assertEquals(1, list.size)
        assertEquals("City General Hospital", list[0].name)
        assertEquals(2, list[0].buildings[0].major)
    }
}
