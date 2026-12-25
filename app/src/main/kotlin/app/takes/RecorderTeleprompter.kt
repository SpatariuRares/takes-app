package app.takes

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.sp
import app.takes.core.TeleprompterPace
import app.takes.core.RemoteTeleprompter
import app.takes.core.Scene
import app.takes.core.SceneList
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

internal enum class PromptMode { Scroll, Duration, Words }

internal enum class PromptBackground(val alpha: Float, val titleRes: Int) {
    Light(0.22f, R.string.teleprompter_bg_light),
    Medium(0.48f, R.string.teleprompter_bg_medium),
    Dark(0.80f, R.string.teleprompter_bg_dark),
    Outline(0f, R.string.teleprompter_bg_outline),
}

internal data class TeleprompterState(
    val enabled: Boolean = false,
    val scenes: SceneList = SceneList(listOf(Scene("", ""))),
    val mode: PromptMode = PromptMode.Scroll,
    val seconds: Int = 60,
    val wordsPerSecond: Float = TeleprompterPace.DEFAULT_WORDS_PER_SECOND,
    val background: PromptBackground = PromptBackground.Light,
    val textSize: Float = 22f,
    val panelHeightDp: Float = 186f,
)

private object TeleprompterPrefs {
    private const val PREFS = "takes_teleprompter"
    private const val KEY_ENABLED = "enabled"
    // Before scenes, the whole script was one string; it becomes the first scene.
    private const val KEY_SCRIPT = "script"
    private const val KEY_SCENES = "scenes"
    private const val KEY_MODE = "mode"
    private const val KEY_SECONDS = "seconds"
    private const val KEY_WORDS_PER_SECOND = "wordsPerSecond"
    private const val KEY_BACKGROUND = "background"
    private const val KEY_TEXT_SIZE = "textSize"
    private const val KEY_PANEL_HEIGHT = "panelHeightDp"
    private const val KEY_SCENE = "scene"

    fun load(context: Context): TeleprompterState {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val mode = prefs.getString(KEY_MODE, null)?.let { runCatching { PromptMode.valueOf(it) }.getOrNull() } ?: PromptMode.Scroll
        val background = prefs.getString(KEY_BACKGROUND, null)?.let { runCatching { PromptBackground.valueOf(it) }.getOrNull() } ?: PromptBackground.Light
        return TeleprompterState(
            enabled = prefs.getBoolean(KEY_ENABLED, false),
            scenes = loadScenes(context, prefs),
            mode = mode,
            seconds = prefs.getInt(KEY_SECONDS, 60).coerceAtLeast(1),
            wordsPerSecond = TeleprompterPace.clampRate(prefs.getFloat(KEY_WORDS_PER_SECOND, TeleprompterPace.DEFAULT_WORDS_PER_SECOND)),
            background = background,
            textSize = prefs.getFloat(KEY_TEXT_SIZE, 22f).coerceIn(16f, 48f),
            panelHeightDp = prefs.getFloat(KEY_PANEL_HEIGHT, 186f).coerceIn(116f, 800f),
        )
    }

    fun save(context: Context, state: TeleprompterState) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean(KEY_ENABLED, state.enabled)
            .putScenes(state.scenes)
            .putString(KEY_MODE, state.mode.name)
            .putInt(KEY_SECONDS, state.seconds.coerceAtLeast(1))
            .putFloat(KEY_WORDS_PER_SECOND, TeleprompterPace.clampRate(state.wordsPerSecond))
            .putString(KEY_BACKGROUND, state.background.name)
            .putFloat(KEY_TEXT_SIZE, state.textSize.coerceIn(16f, 48f))
            .putFloat(KEY_PANEL_HEIGHT, state.panelHeightDp.coerceIn(116f, 800f))
            .apply()
    }

    private fun SharedPreferences.Editor.putScenes(list: SceneList) =
        putString(KEY_SCENES, scenesJson(list.scenes))
            .putInt(KEY_SCENE, list.current.coerceAtLeast(0))
            .remove(KEY_SCRIPT)

    fun saveScenes(context: Context, list: SceneList) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putScenes(list).apply()
    }

    private fun loadScenes(context: Context, prefs: SharedPreferences): SceneList {
        val current = prefs.getInt(KEY_SCENE, 0).coerceAtLeast(0)
        val json = prefs.getString(KEY_SCENES, null)
        val scenes = json?.let { text ->
            runCatching {
                val array = JSONArray(text)
                List(array.length()) { i ->
                    val scene = array.getJSONObject(i)
                    Scene(scene.optString("name"), scene.optString("text"))
                }
            }.getOrNull()
        }?.takeIf { it.isNotEmpty() }
            ?: listOf(Scene(context.getString(R.string.teleprompter_scene_default, 1), prefs.getString(KEY_SCRIPT, "") ?: ""))
        return SceneList(scenes, current.coerceAtMost(scenes.size - 1))
    }

    private fun scenesJson(scenes: List<Scene>): String = JSONArray().apply {
        scenes.forEach { put(JSONObject().put("name", it.name).put("text", it.text)) }
    }.toString()

    fun observe(context: Context, onChange: (TeleprompterState) -> Unit): () -> Unit {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> onChange(load(context)) }
        prefs.registerOnSharedPreferenceChangeListener(listener)
        return { prefs.unregisterOnSharedPreferenceChangeListener(listener) }
    }
}

internal fun remoteTeleprompter(context: Context): RemoteTeleprompter {
    val app = context.applicationContext
    return RemoteTeleprompter(
        load = {
            val state = TeleprompterPrefs.load(app)
            RemoteTeleprompter.State(state.scenes, state.enabled)
        },
        save = { TeleprompterPrefs.saveScenes(app, it) },
    )
}

/** The name of the teleprompter scene on the camera, which a take starting now is named after; null when it is off. */
internal fun teleprompterSceneForTake(context: Context): String? {
    val state = TeleprompterPrefs.load(context)
    if (!state.enabled) return null
    val index = state.scenes.shown() ?: return null
    return state.scenes.scenes[index].name.ifBlank { context.getString(R.string.teleprompter_scene_default, index + 1) }
}

@Composable
internal fun rememberTeleprompterState(): TeleprompterState {
    val context = LocalContext.current
    var state by remember { mutableStateOf(TeleprompterPrefs.load(context)) }
    DisposableEffect(context) {
        val stop = TeleprompterPrefs.observe(context) { state = it }
        onDispose { stop() }
    }
    return state
}

@Composable
internal fun TeleprompterSettingsScreen(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val state = rememberTeleprompterState()
    fun update(transform: (TeleprompterState) -> TeleprompterState) {
        TeleprompterPrefs.save(context, transform(TeleprompterPrefs.load(context)))
    }

    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp)) {
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color(0xFF2C2C2E)).padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(stringResource(R.string.teleprompter_enable), color = Color.White, modifier = Modifier.weight(1f))
            Switch(checked = state.enabled, onCheckedChange = { enabled -> update { it.copy(enabled = enabled) } })
        }
        Text(
            stringResource(R.string.teleprompter_enable_note),
            color = Color(0xFF98989F),
            fontSize = 12.sp,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
        )

        Spacer(Modifier.height(12.dp))
        Text(stringResource(R.string.teleprompter_scrolling), color = Color(0xFF98989F), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color(0xFF2C2C2E)).padding(14.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(
                    selected = state.mode == PromptMode.Scroll,
                    onClick = { update { it.copy(mode = PromptMode.Scroll) } },
                    label = { Text(stringResource(R.string.teleprompter_mode_scroll)) },
                )
                FilterChip(
                    selected = state.mode == PromptMode.Duration,
                    onClick = { update { it.copy(mode = PromptMode.Duration) } },
                    label = { Text(stringResource(R.string.teleprompter_mode_duration)) },
                )
                FilterChip(
                    selected = state.mode == PromptMode.Words,
                    onClick = { update { it.copy(mode = PromptMode.Words) } },
                    label = { Text(stringResource(R.string.teleprompter_mode_words)) },
                )
            }
            if (state.mode == PromptMode.Words) {
                Spacer(Modifier.height(8.dp))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.teleprompter_pace), color = Color.White, modifier = Modifier.weight(1f))
                    Text(stringResource(R.string.teleprompter_words_per_second, state.wordsPerSecond), color = Color(0xFF98989F), fontWeight = FontWeight.Medium)
                }
                Slider(
                    value = state.wordsPerSecond,
                    onValueChange = { rate -> update { it.copy(wordsPerSecond = TeleprompterPace.clampRate(rate)) } },
                    valueRange = TeleprompterPace.MIN_WORDS_PER_SECOND..TeleprompterPace.MAX_WORDS_PER_SECOND,
                    steps = 39,
                )
            }
            if (state.mode == PromptMode.Duration) {
                val mins = state.seconds / 60
                val secs = state.seconds % 60
                Spacer(Modifier.height(8.dp))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(stringResource(R.string.teleprompter_reading_time), color = Color.White)
                    Text("%d:%02d".format(mins, secs), color = Color(0xFF98989F), fontWeight = FontWeight.Medium)
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { update { it.copy(seconds = (mins - 1).coerceAtLeast(0) * 60 + secs.coerceAtLeast(if (mins - 1 <= 0) 1 else 0)) } }, enabled = mins > 0) {
                            Icon(Icons.Filled.Remove, null, tint = Color.White)
                        }
                        Text(stringResource(R.string.teleprompter_minutes, mins), color = Color.White, fontSize = 14.sp)
                        IconButton(onClick = { update { it.copy(seconds = (mins + 1).coerceAtMost(99) * 60 + secs) } }, enabled = mins < 99) {
                            Icon(Icons.Filled.Add, null, tint = Color.White)
                        }
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { update { it.copy(seconds = (it.seconds - 5).coerceAtLeast(1)) } }, enabled = state.seconds > 1) {
                            Icon(Icons.Filled.Remove, null, tint = Color.White)
                        }
                        Text(stringResource(R.string.teleprompter_seconds, secs), color = Color.White, fontSize = 14.sp)
                        IconButton(onClick = { update { it.copy(seconds = (it.seconds + 5).coerceAtMost(99 * 60 + 59)) } }) {
                            Icon(Icons.Filled.Add, null, tint = Color.White)
                        }
                    }
                }
            }
            Text(
                stringResource(
                    when (state.mode) {
                        PromptMode.Scroll -> R.string.teleprompter_scroll_note
                        PromptMode.Duration -> R.string.teleprompter_duration_note
                        PromptMode.Words -> R.string.teleprompter_words_note
                    },
                ),
                color = Color(0xFF98989F),
                fontSize = 12.sp,
                modifier = Modifier.padding(top = 6.dp),
            )
        }

        Spacer(Modifier.height(12.dp))
        Text(stringResource(R.string.teleprompter_scenes), color = Color(0xFF98989F), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
        val defaultName = stringResource(R.string.teleprompter_scene_default, state.scenes.scenes.size + 1)
        var confirmDelete by remember(state.scenes) { mutableStateOf<Int?>(null) }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            state.scenes.scenes.forEachIndexed { index, scene ->
                SceneEditor(
                    index = index,
                    scene = scene,
                    count = state.scenes.scenes.size,
                    onCamera = state.scenes.scenes.size > 1 && state.scenes.shown() == index,
                    onChange = { changed -> update { it.copy(scenes = it.scenes.edit(index) { changed }) } },
                    onMove = { to -> update { it.copy(scenes = it.scenes.move(index, to)) } },
                    onDelete = {
                        if (scene.text.isBlank()) update { it.copy(scenes = it.scenes.remove(index)) } else confirmDelete = index
                    },
                )
            }
        }
        TextButton(onClick = { update { it.copy(scenes = it.scenes.add(defaultName)) } }, modifier = Modifier.padding(top = 4.dp)) {
            Icon(Icons.Filled.Add, null, tint = SettingsCyan)
            Spacer(Modifier.width(6.dp))
            Text(stringResource(R.string.teleprompter_add_scene), color = SettingsCyan)
        }
        confirmDelete?.let { index ->
            val name = state.scenes.scenes.getOrNull(index)?.name?.ifBlank { null }
                ?: stringResource(R.string.teleprompter_scene_default, index + 1)
            AlertDialog(
                onDismissRequest = { confirmDelete = null },
                title = { Text(stringResource(R.string.teleprompter_delete_scene_title, name)) },
                text = { Text(stringResource(R.string.teleprompter_delete_scene_text)) },
                confirmButton = {
                    TextButton(onClick = { update { it.copy(scenes = it.scenes.remove(index)) }; confirmDelete = null }) {
                        Text(stringResource(R.string.teleprompter_delete_scene))
                    }
                },
                dismissButton = { TextButton(onClick = { confirmDelete = null }) { Text(stringResource(android.R.string.cancel)) } },
            )
        }

        Spacer(Modifier.height(12.dp))
        Text(stringResource(R.string.teleprompter_appearance), color = Color(0xFF98989F), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color(0xFF2C2C2E)).padding(14.dp)) {
            var bgMenu by remember { mutableStateOf(false) }
            Row(
                Modifier.fillMaxWidth().clickable(role = Role.DropdownList) { bgMenu = true }.heightIn(min = 44.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(stringResource(R.string.teleprompter_background), color = Color.White, modifier = Modifier.weight(1f))
                Box {
                    Text(stringResource(state.background.titleRes), color = Color(0xFF98989F))
                    DropdownMenu(bgMenu, { bgMenu = false }) {
                        PromptBackground.entries.forEach { bg ->
                            DropdownMenuItem(
                                text = { Text(stringResource(bg.titleRes)) },
                                onClick = { update { it.copy(background = bg) }; bgMenu = false },
                                trailingIcon = { if (bg == state.background) Icon(Icons.Filled.Check, null) },
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(6.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.teleprompter_text_size), color = Color.White, modifier = Modifier.weight(1f))
                Text("${state.textSize.roundToInt()} pt", color = Color(0xFF98989F))
            }
            Slider(
                value = state.textSize,
                onValueChange = { size -> update { it.copy(textSize = (size / 2f).roundToInt() * 2f) } },
                valueRange = 16f..48f,
                steps = 15,
            )
            Spacer(Modifier.height(8.dp))
            val sample = state.scenes.shown()?.let { state.scenes.scenes[it].text }?.lineSequence()?.firstOrNull { it.isNotBlank() }?.take(120)
                ?: stringResource(R.string.teleprompter_sample)
            Box(
                Modifier.fillMaxWidth().height(80.dp).clip(RoundedCornerShape(10.dp))
                    .background(Brush.horizontalGradient(listOf(Color(0xFF424242), Color(0xFFEAEAEA))))
                    .padding(8.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                Box(
                    Modifier.fillMaxSize().clip(RoundedCornerShape(8.dp)).background(Color.Black.copy(alpha = state.background.alpha)).padding(horizontal = 12.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    PromptText(text = sample, background = state.background, points = state.textSize, maxLines = 2)
                }
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun PromptText(
    text: String,
    background: PromptBackground,
    points: Float,
    maxLines: Int = Int.MAX_VALUE,
    highlight: IntRange? = null,
    onTextLayout: (TextLayoutResult) -> Unit = {},
) {
    val base = TextStyle(fontSize = points.sp, fontWeight = FontWeight.SemiBold)
    val shown = highlightedText(text, highlight)
    if (background == PromptBackground.Outline) {
        Box {
            Text(
                text = text,
                maxLines = maxLines,
                overflow = TextOverflow.Ellipsis,
                style = base.copy(
                    color = Color.Black,
                    drawStyle = Stroke(width = 6f, join = StrokeJoin.Round),
                ),
            )
            Text(
                text = shown,
                maxLines = maxLines,
                overflow = TextOverflow.Ellipsis,
                onTextLayout = onTextLayout,
                style = base.copy(color = Color.White),
            )
        }
    } else {
        Text(
            text = shown,
            maxLines = maxLines,
            overflow = TextOverflow.Ellipsis,
            onTextLayout = onTextLayout,
            style = base.copy(
                color = Color.White,
                shadow = Shadow(color = Color.Black.copy(alpha = 0.85f), offset = Offset(0f, 1f), blurRadius = 3f),
            ),
        )
    }
}

private val PromptHighlight = Color(0xFFFFD60A)

private fun highlightedText(text: String, highlight: IntRange?): AnnotatedString {
    if (highlight == null || highlight.isEmpty() || highlight.last >= text.length) return AnnotatedString(text)
    return buildAnnotatedString {
        append(text, 0, highlight.first)
        withStyle(SpanStyle(color = PromptHighlight)) { append(text, highlight.first, highlight.last + 1) }
        append(text, highlight.last + 1, text.length)
    }
}

@Composable
internal fun CameraTeleprompter(
    recording: Boolean,
    rewindKey: Int,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val state = rememberTeleprompterState()
    if (!state.enabled) return
    val sceneIndex = state.scenes.shown() ?: return
    val sceneText = state.scenes.scenes[sceneIndex].text.trim()
    val atScene = state.scenes.copy(current = sceneIndex)

    val density = LocalDensity.current
    val scroll = rememberScrollState()
    val dragged by scroll.interactionSource.collectIsDraggedAsState()
    var viewportHeightPx by remember { mutableIntStateOf(0) }
    var dragDeltaDp by remember { mutableFloatStateOf(0f) }

    // Words mode: the elapsed reading time decides the current word, which sits on a fixed reading line.
    val wordsMode = state.mode == PromptMode.Words
    val words = remember(sceneText) { TeleprompterPace.wordSpans(sceneText) }
    val wordsPerSecond = state.wordsPerSecond.toDouble()
    var elapsed by remember { mutableDoubleStateOf(0.0) }
    val currentWord by remember(words, wordsPerSecond) {
        derivedStateOf { TeleprompterPace.wordIndexAt(elapsed, wordsPerSecond, words.size) }
    }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val padPx = with(density) { 18.dp.toPx() }.coerceAtMost(viewportHeightPx / 2f)
    val lineHeightPx = layout?.takeIf { it.lineCount > 0 }?.let { it.getLineBottom(0) - it.getLineTop(0) } ?: 0f
    val readingLinePx = maxOf(viewportHeightPx * 0.35f, lineHeightPx / 2f + padPx)

    LaunchedEffect(rewindKey, sceneIndex, sceneText) {
        elapsed = 0.0
        // In Words mode the reading-line effect below puts the first word back on the line.
        if (!wordsMode) scroll.scrollTo(0)
    }

    LaunchedEffect(recording, wordsMode, wordsPerSecond, words, dragged) {
        if (!recording || !wordsMode || dragged || words.isEmpty()) return@LaunchedEffect
        val end = TeleprompterPace.secondsAtWord(words.size, wordsPerSecond)
        var lastNanos = 0L
        while (elapsed < end) {
            withFrameNanos { now ->
                if (lastNanos != 0L) elapsed = minOf(end, elapsed + (now - lastNanos) / 1_000_000_000.0)
                lastNanos = now
            }
        }
    }

    // After a swipe, continue from the first word of the line left on the reading line.
    LaunchedEffect(dragged) {
        if (dragged || !wordsMode) return@LaunchedEffect
        val text = layout ?: return@LaunchedEffect
        if (words.isEmpty() || text.lineCount == 0) return@LaunchedEffect
        val line = text.getLineForVerticalPosition(scroll.value - padPx)
        val lineStart = text.getLineStart(line)
        val index = words.indexOfFirst { it.last >= lineStart }.takeIf { it >= 0 } ?: (words.size - 1)
        elapsed = TeleprompterPace.secondsAtWord(index, wordsPerSecond)
    }

    // Keep the current word's line centered on the reading line.
    LaunchedEffect(wordsMode, currentWord, layout, viewportHeightPx, dragged, rewindKey, sceneIndex, scroll.maxValue) {
        if (!wordsMode || dragged) return@LaunchedEffect
        val text = layout ?: return@LaunchedEffect
        val span = words.getOrNull(currentWord) ?: return@LaunchedEffect
        val line = text.getLineForOffset(span.first)
        val center = (text.getLineTop(line) + text.getLineBottom(line)) / 2f
        val target = (padPx + center).roundToInt().coerceIn(0, scroll.maxValue)
        if (target != scroll.value) scroll.animateScrollTo(target)
    }

    LaunchedEffect(recording, state.mode, state.seconds, sceneText, dragged, scroll.maxValue) {
        if (!recording || state.mode != PromptMode.Duration || dragged || scroll.maxValue <= 0) return@LaunchedEffect
        var lastNanos = 0L
        var fractional = scroll.value.toDouble()
        val ratePxPerSec = scroll.maxValue.toDouble() / state.seconds.coerceAtLeast(1)
        while (recording && scroll.value < scroll.maxValue) {
            withFrameNanos { now ->
                if (lastNanos != 0L) {
                    val dt = (now - lastNanos) / 1_000_000_000.0
                    fractional = minOf(scroll.maxValue.toDouble(), fractional + dt * ratePxPerSec)
                    val target = fractional.roundToInt()
                    if (target != scroll.value) {
                        scroll.dispatchRawDelta((target - scroll.value).toFloat())
                    }
                }
                lastNanos = now
            }
        }
    }

    BoxWithConstraints(modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        val maxDp = maxHeight.value.coerceAtLeast(116f)
        val minDp = minOf(116f, maxDp)
        val heightDp = (state.panelHeightDp + dragDeltaDp).coerceIn(minDp, maxDp)
        val gripDp = minOf(36f, heightDp / 2f)

        Column(
            Modifier.widthIn(max = 520.dp).fillMaxWidth().height(heightDp.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                Modifier.weight(1f).fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color.Black.copy(alpha = state.background.alpha))
                    .onSizeChanged { viewportHeightPx = it.height },
            ) {
                val pad = with(density) { padPx.toDp() }
                if (wordsMode && lineHeightPx > 0f) {
                    Box(
                        Modifier.fillMaxWidth()
                            .offset { IntOffset(0, (readingLinePx - lineHeightPx / 2f).roundToInt()) }
                            .height(with(density) { lineHeightPx.toDp() })
                            .background(Color.White.copy(alpha = 0.2f)),
                    )
                }
                Column(
                    Modifier.fillMaxSize().verticalScroll(scroll).padding(horizontal = 16.dp, vertical = pad),
                ) {
                    if (wordsMode) Spacer(Modifier.height(with(density) { readingLinePx.toDp() }))
                    PromptText(
                        text = sceneText,
                        background = state.background,
                        points = state.textSize,
                        highlight = if (wordsMode) words.getOrNull(currentWord) else null,
                        onTextLayout = { layout = it },
                    )
                    Spacer(Modifier.height(with(density) { (viewportHeightPx * if (wordsMode) 1f else 0.4f).toDp() }))
                }
            }
            val resizeDesc = stringResource(R.string.teleprompter_resize)
            Box(Modifier.fillMaxWidth().height(gripDp.dp)) {
                if (state.scenes.scenes.size > 1) {
                    SceneSwitcher(
                        index = sceneIndex,
                        count = state.scenes.scenes.size,
                        previous = atScene.step(-1).takeIf { !recording },
                        next = atScene.step(+1).takeIf { !recording },
                        onSelect = { TeleprompterPrefs.save(context, state.copy(scenes = state.scenes.copy(current = it))) },
                        modifier = Modifier.align(Alignment.CenterStart),
                    )
                }
                Box(
                    Modifier.align(Alignment.Center).width(84.dp).height(gripDp.dp)
                        .semantics { contentDescription = resizeDesc; stateDescription = "${heightDp.roundToInt()} dp" }
                        .pointerInput(state.panelHeightDp, minDp, maxDp) {
                            detectVerticalDragGestures(
                                onDragEnd = {
                                    val next = (state.panelHeightDp + dragDeltaDp).coerceIn(minDp, maxDp)
                                    dragDeltaDp = 0f
                                    TeleprompterPrefs.save(context, state.copy(panelHeightDp = next))
                                },
                                onDragCancel = { dragDeltaDp = 0f },
                            ) { _, dragAmount ->
                                dragDeltaDp = (state.panelHeightDp + dragDeltaDp + with(density) { dragAmount.toDp().value }).coerceIn(minDp, maxDp) - state.panelHeightDp
                            }
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        Modifier.width(40.dp).height(5.dp).clip(CircleShape)
                            .background(Color.White).border(1.dp, Color.Black.copy(alpha = 0.75f), CircleShape),
                    )
                }
            }
        }
    }
}

/** Previous and next scene, with the current one as "3/10". Locked while recording so a take keeps its scene. */
@Composable
private fun SceneSwitcher(index: Int, count: Int, previous: Int?, next: Int?, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    val sceneDesc = stringResource(R.string.teleprompter_scene_of, index + 1, count)
    Row(
        modifier.clip(CircleShape).background(Color.Black.copy(alpha = 0.55f)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = { previous?.let(onSelect) }, enabled = previous != null, modifier = Modifier.size(36.dp)) {
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, stringResource(R.string.teleprompter_previous_scene), tint = Color.White.copy(alpha = if (previous != null) 1f else 0.35f))
        }
        Text(
            "${index + 1}/$count",
            color = Color.White,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { contentDescription = sceneDesc },
        )
        IconButton(onClick = { next?.let(onSelect) }, enabled = next != null, modifier = Modifier.size(36.dp)) {
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, stringResource(R.string.teleprompter_next_scene), tint = Color.White.copy(alpha = if (next != null) 1f else 0.35f))
        }
    }
}

/** One scene in the settings: its name, its text, and the buttons to move or delete it. */
@Composable
private fun SceneEditor(
    index: Int,
    scene: Scene,
    count: Int,
    onCamera: Boolean,
    onChange: (Scene) -> Unit,
    onMove: (Int) -> Unit,
    onDelete: () -> Unit,
) {
    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedTextColor = Color.White,
        unfocusedTextColor = Color.White,
        focusedContainerColor = Color(0xFF3A3A3C),
        unfocusedContainerColor = Color(0xFF3A3A3C),
        focusedBorderColor = SettingsCyan,
        unfocusedBorderColor = Color.Transparent,
    )
    val defaultName = stringResource(R.string.teleprompter_scene_default, index + 1)
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color(0xFF2C2C2E))
            .then(if (onCamera) Modifier.border(1.dp, SettingsCyan, RoundedCornerShape(14.dp)) else Modifier)
            .padding(start = 12.dp, end = 4.dp, top = 8.dp, bottom = 12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("${index + 1}", color = Color(0xFF98989F), fontWeight = FontWeight.SemiBold, modifier = Modifier.width(24.dp))
            if (onCamera) {
                Text(stringResource(R.string.teleprompter_on_camera), color = SettingsCyan, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }
            Spacer(Modifier.weight(1f))
            IconButton(onClick = { onMove(index - 1) }, enabled = index > 0) {
                Icon(Icons.Filled.KeyboardArrowUp, stringResource(R.string.teleprompter_move_scene_up), tint = if (index > 0) Color.White else Color(0xFF55555A))
            }
            IconButton(onClick = { onMove(index + 1) }, enabled = index < count - 1) {
                Icon(Icons.Filled.KeyboardArrowDown, stringResource(R.string.teleprompter_move_scene_down), tint = if (index < count - 1) Color.White else Color(0xFF55555A))
            }
            IconButton(onClick = onDelete) {
                Icon(Icons.Filled.Delete, stringResource(R.string.teleprompter_delete_scene), tint = Color(0xFFFF6961))
            }
        }
        Column(Modifier.padding(end = 8.dp)) {
            OutlinedTextField(
                value = scene.name,
                onValueChange = { onChange(scene.copy(name = it)) },
                label = { Text(stringResource(R.string.teleprompter_scene_name)) },
                placeholder = { Text(defaultName, color = Color(0xFF707078)) },
                singleLine = true,
                colors = fieldColors,
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = scene.text,
                onValueChange = { onChange(scene.copy(text = it)) },
                placeholder = { Text(stringResource(R.string.teleprompter_script_placeholder), color = Color(0xFF707078)) },
                colors = fieldColors,
                shape = RoundedCornerShape(10.dp),
                minLines = 3,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}
