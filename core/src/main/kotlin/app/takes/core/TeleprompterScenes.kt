package app.takes.core

import kotlinx.serialization.Serializable

/** One teleprompter scene: the name its takes are called by, and the text to read. */
@Serializable
data class Scene(val name: String, val text: String)

/**
 * The teleprompter's scenes in order, and the one shown on the camera.
 * There is always at least one scene; scenes without text are skipped on the camera.
 */
data class SceneList(val scenes: List<Scene>, val current: Int = 0) {
    fun add(name: String): SceneList = copy(scenes = scenes + Scene(name, ""))

    fun edit(index: Int, transform: (Scene) -> Scene): SceneList {
        if (index !in scenes.indices) return this
        return copy(scenes = scenes.toMutableList().also { it[index] = transform(it[index]) })
    }

    /** Removes a scene; the last one is only emptied. The current mark stays on the same scene, or the next one. */
    fun remove(index: Int): SceneList {
        if (index !in scenes.indices) return this
        if (scenes.size == 1) return copy(scenes = listOf(scenes[0].copy(text = "")), current = 0)
        val rest = scenes.filterIndexed { i, _ -> i != index }
        val next = when {
            index < current -> current - 1
            else -> current
        }
        return SceneList(rest, next.coerceIn(0, rest.size - 1))
    }

    /** Moves the scene at [from] to [to]; the current mark follows the scene it was on. */
    fun move(from: Int, to: Int): SceneList {
        if (from !in scenes.indices || to !in scenes.indices || from == to) return this
        val moved = scenes.toMutableList().apply { add(to, removeAt(from)) }
        val next = when {
            current == from -> to
            from < current && to >= current -> current - 1
            from > current && to <= current -> current + 1
            else -> current
        }
        return SceneList(moved, next)
    }

    /** The scene with text in [direction] (+1 or -1) from the current one, or null at the end. */
    fun step(direction: Int): Int? {
        var i = current + direction
        while (i in scenes.indices) {
            if (scenes[i].text.isNotBlank()) return i
            i += direction
        }
        return null
    }

    /** The scene the camera shows: the current one, else the nearest with text after it, then before it. */
    fun shown(): Int? {
        if (scenes.isEmpty()) return null
        val at = current.coerceIn(0, scenes.size - 1)
        if (scenes[at].text.isNotBlank()) return at
        return copy(current = at).step(+1) ?: copy(current = at).step(-1)
    }
}
