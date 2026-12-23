package app.takes.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class RemoteEditorSourcesTest {
    private val source = SourceMedia(
        id = "S1", filename = "internal.mp4", duration = 10.0, recordedAt = 1730000000123L,
        originalName = TakeNames.next("Caffè", "Prova", emptyList()),
    )

    @Test fun onlyDisplayMetadataAndCurrentVideoPlacementsAreExposed() {
        val project = Project(title = "Test", id = "project", sources = listOf(source))
        val edit = EditState(listOf(
            TimelineClip(id = "A", sourceID = "S1", start = 6.0, end = 8.0),
            TimelineClip(id = "B", sourceID = "S1", start = 1.0, end = 4.0),
        ))
        val result = Json.parseToJsonElement(remoteSourcesJson(project, edit, "project.0.1"))
        assertEquals(Json.parseToJsonElement("""
            {"id":"project","revision":"project.0.1","sources":[
              {"id":"S1","originalName":"Caffè – Prova 1","duration":10.0,"recordedAt":1730000000123,
               "kind":"video","video":[{"id":"A","start":0.0,"end":2.0,"layer":0},
                                        {"id":"B","start":2.0,"end":5.0,"layer":1}]}
            ]}
        """), result)
    }

    @Test fun keepsUnusedAndUnnamedSourcesAndDistinguishesPhotosAndAudio() {
        val project = Project(title = "Test", sources = listOf(
            source.copy(originalName = null), source.copy(id = "S2", audioOnly = true),
            source.copy(id = "S3", isStillPhoto = true),
        ))
        val sources = Json.parseToJsonElement(remoteSourcesJson(project, EditState(), "r")).jsonObject
            .getValue("sources").jsonArray.map { it.jsonObject }
        assertEquals(JsonNull, sources.first()["originalName"])
        assertEquals(listOf("video", "audio", "photo"), sources.map { it.getValue("kind").jsonPrimitive.content })
        assertEquals(listOf(0, 0, 0), sources.map { it.getValue("video").jsonArray.size })
    }
}
