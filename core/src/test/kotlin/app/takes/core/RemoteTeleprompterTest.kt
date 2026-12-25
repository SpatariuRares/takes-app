package app.takes.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.*
import org.junit.Test

class RemoteTeleprompterTest {
    private var list = SceneList(listOf(Scene("Intro", "Prima")))
    private var enabled = true
    private var writes = 0
    private fun session() = RemoteTeleprompter(
        load = { RemoteTeleprompter.State(list, enabled) },
        save = { list = it; writes++ },
    )
    private val remote = session()
    private fun revision() = Json.parseToJsonElement(remote.get()).jsonObject.getValue("revision").jsonPrimitive.content
    private fun replacement(version: String, at: Int = 0) = """
        {"revision":"$version","current":$at,"scenes":[
            {"name":"Prima","text":""},{"name":"Caffè","text":"È pronto? 🎥"}
        ]}
    """.toByteArray()

    @Test fun replacementPreservesOrderUnicodeAndCameraFallback() {
        val before = revision()
        val response = Json.parseToJsonElement(remote.put(replacement(before))).jsonObject
        assertEquals(1, writes)
        assertEquals(listOf(Scene("Prima", ""), Scene("Caffè", "È pronto? 🎥")), list.scenes)
        assertEquals("0", response["current"].toString())
        assertEquals("1", response["shown"].toString())
        assertNotEquals(before, revision())
        assertEquals(revision(), response.getValue("revision").jsonPrimitive.content)
        enabled = false
        assertEquals(JsonNull, Json.parseToJsonElement(remote.get()).jsonObject["shown"])
    }

    @Test fun localEditsAndNewSessionsRejectStaleReplacements() {
        val before = revision()
        list = list.edit(0) { it.copy(text = "Saved on the phone") }
        assertEquals(409, assertThrows(RemoteEditException::class.java) { remote.put(replacement(before)) }.status)
        assertEquals(409, assertThrows(RemoteEditException::class.java) { session().put(replacement(revision())) }.status)
        assertEquals("Saved on the phone", list.scenes.single().text)
        assertEquals(0, writes)
    }

    @Test fun changingTheCurrentSceneInvalidatesThePreviousRevision() {
        remote.put(replacement(revision(), 1))
        val version = revision()
        list = list.copy(current = 0)
        assertNotEquals(version, revision())
        assertEquals(409, assertThrows(RemoteEditException::class.java) { remote.put(replacement(version)) }.status)
        assertEquals(1, writes)
    }

    @Test fun invalidRequestsAreAtomic() {
        val version = revision()
        for (body in listOf(
            replacement(version, -1), replacement(version, 2),
            """{"revision":"$version","current":0,"scenes":[]}""".toByteArray(),
            """{"revision":"$version","current":0,"scenes":[{"name":"A"}]}""".toByteArray(),
            """{"revision":"$version","current":0,"scenes":[{"name":"A","text":"B"}],"enabled":true}""".toByteArray(),
            byteArrayOf(0xff.toByte()),
        )) {
            assertThrows(RemoteEditException::class.java) { remote.put(body) }
        }
        assertEquals(0, writes)
        assertEquals(version, revision())
    }
}
