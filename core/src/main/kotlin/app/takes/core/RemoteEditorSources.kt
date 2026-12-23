package app.takes.core

import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/** One snapshot for GET /sources. Only expose display names and timing, never storage paths or capture events. */
fun remoteSourcesJson(project: Project, edit: EditState, revision: String): String {
    val clips = edit.toTimeline().video.groupBy { it.content.sourceID }
    return buildJsonObject {
        put("id", project.id)
        put("revision", revision)
        putJsonArray("sources") {
            for (source in project.sources) {
                addJsonObject {
                    put("id", source.id)
                    put("originalName", source.originalName)
                    put("duration", source.duration)
                    put("recordedAt", source.recordedAt)
                    val kind = when {
                        source.audioOnly == true -> "audio"
                        source.isStillPhoto == true -> "photo"
                        else -> "video"
                    }
                    put("kind", kind)
                    // A source can be unused, trimmed, split or repeated in the open edit.
                    putJsonArray("video") {
                        for (clip in clips[source.id].orEmpty().sortedBy { it.start }) {
                            addJsonObject {
                                put("id", clip.id)
                                put("start", clip.start.seconds)
                                put("end", clip.end.seconds)
                                put("layer", clip.layer)
                            }
                        }
                    }
                }
            }
        }
    }.toString()
}
