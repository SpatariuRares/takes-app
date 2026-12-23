package app.takes.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** One approved AI Server session. All reads and writes run on the editor's main thread. */
class RemoteTeleprompter(
    private val load: () -> State,
    private val save: (SceneList) -> Unit,
) {
    data class State(val list: SceneList, val enabled: Boolean)

    @Serializable
    private data class Replacement(val revision: String, val current: Int, val scenes: List<Scene>)

    @Serializable
    private data class Snapshot(
        val revision: String,
        val current: Int,
        val scenes: List<Scene>,
        val enabled: Boolean,
        val shown: Int?,
    )

    // A project revision cannot detect changes to app-wide preferences.
    private var observed: SceneList? = null
    private var revision = ""

    private fun snapshot(): Snapshot {
        val (list, enabled) = load()
        if (list != observed) {
            observed = list
            revision = newID()
        }
        return Snapshot(revision, list.current, list.scenes, enabled, if (enabled) list.shown() else null)
    }

    fun get(): String = Json.encodeToString(snapshot())

    fun put(body: ByteArray): String {
        val next = try {
            Json.decodeFromString<Replacement>(body.decodeToString(throwOnInvalidSequence = true))
        } catch (_: IllegalArgumentException) {
            throw RemoteEditException("Invalid teleprompter document.", 400)
        } catch (_: java.nio.charset.CharacterCodingException) {
            throw RemoteEditException("Invalid UTF-8.", 400)
        }
        if (next.current !in next.scenes.indices) {
            throw RemoteEditException("Supply at least one scene and a valid current index.")
        }
        if (next.revision != snapshot().revision) {
            throw RemoteEditException("Scenes changed. Read /scenes again before editing.", 409)
        }
        save(SceneList(next.scenes, next.current))
        return get()
    }
}
