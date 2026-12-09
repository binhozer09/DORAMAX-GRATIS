package com.meuplayer.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors
import android.util.LruCache

/** Catálogo nativo de produção do DORAMAX GRÁTIS. */
class NativeCatalogView(context: Context) : FrameLayout(context) {
    private lateinit var adapter: NativeCatalogGridAdapter
    private lateinit var searchInput: EditText
    private var catalogRecycler: RecyclerView? = null
    private var allVideos: List<Video> = emptyList()
    var onVideoSelected: ((String) -> Unit)? = null
    var onVideoPreload: ((String?) -> Unit)? = null
    var onClose: (() -> Unit)? = null
    private var preloadCandidateId: String? = null

    init {
        buildCatalog()
    }

    fun submitVideos(raw: String) {
        val updatedVideos = parseVideos(raw)
        if (updatedVideos == allVideos) {
            catalogRecycler?.post { updatePreloadCandidate() }
            return
        }

        val grid = catalogRecycler
        val layout = grid?.layoutManager as? GridLayoutManager
        val previousPosition = layout?.findFirstVisibleItemPosition() ?: 0
        val previousTop = layout?.findViewByPosition(previousPosition)?.top ?: 0
        val query = normalize(searchInput.text.toString())

        allVideos = updatedVideos
        val visibleVideos = if (query.isBlank()) allVideos else allVideos.filter {
            normalize(it.title).contains(query)
        }
        adapter.submit(visibleVideos) {
            if (layout != null && adapter.itemCount > 0) {
                layout.scrollToPositionWithOffset(
                    previousPosition.coerceIn(0, adapter.itemCount - 1),
                    previousTop
                )
            }
            grid?.post { updatePreloadCandidate() }
        }
    }

    private fun shuffleAllVideos() {
        if (allVideos.size <= 1) return
        val previousTopIds = allVideos.take(12).map { it.id }.toSet()
        val newTopPool = allVideos.filterNot { it.id in previousTopIds }
        allVideos = if (newTopPool.size >= minOf(12, allVideos.size)) {
            val newTop = newTopPool.shuffled().take(12)
            val selectedIds = newTop.map { it.id }.toSet()
            newTop + allVideos.filterNot { it.id in selectedIds }.shuffled()
        } else {
            allVideos.shuffled()
        }
        val query = normalize(searchInput.text.toString())
        adapter.submit(if (query.isBlank()) allVideos else allVideos.filter {
            normalize(it.title).contains(query)
        })
        catalogRecycler?.scrollToPosition(0)
    }

    fun trimMemory(level: Int) {
        NativePosterLoader.onTrimMemory(level)
    }

    fun activate() {
        post { updatePreloadCandidate() }
    }

    fun deactivate() {
        preloadCandidateId = null
        onVideoPreload?.invoke(null)
    }

    fun release() {
        deactivate()
        NativePosterLoader.cancelAll()
    }

    private fun updatePreloadCandidate() {
        val grid = catalogRecycler ?: return
        if (grid.visibility != View.VISIBLE || !grid.isShown) return
        val layout = grid.layoutManager as? GridLayoutManager ?: return
        val position = layout.findFirstVisibleItemPosition()
        val video = adapter.currentList.getOrNull(position) ?: return
        if (preloadCandidateId == video.id) return
        preloadCandidateId = video.id
        onVideoPreload?.invoke(video.id)
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (visibility == View.VISIBLE) {
            activate()
        } else {
            deactivate()
        }
    }

    companion object {
        fun trimSharedMemory(level: Int) {
            NativePosterLoader.onTrimMemory(level)
        }
    }

    private fun buildCatalog() {
        setBackgroundColor(Color.rgb(8, 9, 13))
        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(8, 9, 13))
        }

        val toolbar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(8), dp(16), dp(8))
        }
        val back = TextView(context).apply {
            text = "‹"
            textSize = 34f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            background = rounded(Color.rgb(35, 35, 39), dp(22).toFloat())
            layoutParams = LinearLayout.LayoutParams(dp(42), dp(42)).apply { marginEnd = dp(12) }
            setOnClickListener { onClose?.invoke() }
            contentDescription = "Voltar"
        }
        val heading = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        heading.addView(TextView(context).apply {
            text = "DORAMAX GRÁTIS"
            textSize = 11f
            setTextColor(Color.rgb(229, 9, 20))
            typeface = Typeface.DEFAULT_BOLD
        })
        heading.addView(TextView(context).apply {
            text = "Todos os doramas"
            textSize = 20f
            setTextColor(Color.WHITE)
            typeface = Typeface.DEFAULT_BOLD
        })
        toolbar.addView(back)
        toolbar.addView(heading, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(toolbar)

        searchInput = EditText(context).apply {
            hint = "Pesquisar dorama..."
            setHintTextColor(Color.rgb(155, 160, 170))
            setTextColor(Color.WHITE)
            textSize = 14f
            setSingleLine(true)
            setPadding(dp(13), 0, dp(13), 0)
            background = rounded(Color.rgb(24, 27, 34), dp(9).toFloat())
        }
        root.addView(searchInput, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(44)
        ).apply { setMargins(dp(14), dp(4), dp(14), dp(8)) })

        val shuffleButton = TextView(context).apply {
            text = "↻  Embaralhar doramas"
            textSize = 14f
            setTextColor(Color.WHITE)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            background = rounded(Color.rgb(190, 20, 31), dp(9).toFloat())
            setOnClickListener { shuffleAllVideos() }
        }
        root.addView(shuffleButton, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(42)
        ).apply { setMargins(dp(14), 0, dp(14), dp(12)) })

        adapter = NativeCatalogGridAdapter(
            onClick = { video -> onVideoSelected?.invoke(video.id) },
            onTouchDown = { video -> onVideoPreload?.invoke(video.id) }
        )
        val grid = RecyclerView(context).apply {
            layoutManager = GridLayoutManager(context, 2)
            adapter = this@NativeCatalogView.adapter
            setPadding(dp(14), 0, dp(14), dp(20))
            clipToPadding = false
            setHasFixedSize(true)
            itemAnimator = null
            overScrollMode = View.OVER_SCROLL_NEVER
        }
        grid.addItemDecoration(GridGapDecoration(dp(11), dp(17)))
        catalogRecycler = grid
        grid.addOnScrollListener(object : RecyclerView.OnScrollListener() {
            override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
                if (newState == RecyclerView.SCROLL_STATE_IDLE) updatePreloadCandidate()
            }
        })
        root.addView(grid, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        ))
        addView(root, FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ))

        searchInput.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                val query = normalize(s?.toString().orEmpty())
                adapter.submit(if (query.isBlank()) allVideos else allVideos.filter {
                    normalize(it.title).contains(query)
                })
                grid.scrollToPosition(0)
            }
            override fun afterTextChanged(s: Editable?) = Unit
        })
    }

    private fun parseVideos(raw: String): List<Video> = runCatching {
        val array = JSONArray(raw)
        buildList {
            for (i in 0 until minOf(array.length(), 600)) {
                val item = array.optJSONObject(i) ?: continue
                val id = item.optString("id").trim()
                if (!id.matches(Regex("^[A-Za-z0-9_-]{11}$"))) continue
                val title = item.optString("title", "Dorama").trim().take(180).ifBlank { "Dorama" }
                add(Video(id, title, "DORAMAX GRÁTIS"))
            }
        }
    }.getOrDefault(emptyList())

    private fun normalize(value: String) = value.lowercase()
        .replace(Regex("[áàãâä]"), "a").replace(Regex("[éèêë]"), "e")
        .replace(Regex("[íìîï]"), "i").replace(Regex("[óòõôö]"), "o")
        .replace(Regex("[úùûü]"), "u").replace("ç", "c")

    private fun rounded(color: Int, radius: Float) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = radius
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private class GridGapDecoration(private val horizontal: Int, private val vertical: Int) :
        RecyclerView.ItemDecoration() {
        override fun getItemOffsets(outRect: android.graphics.Rect, view: View, parent: RecyclerView, state: RecyclerView.State) {
            val position = parent.getChildAdapterPosition(view)
            if (position == RecyclerView.NO_POSITION) return
            val column = position % 2
            outRect.left = if (column == 0) 0 else horizontal / 2
            outRect.right = if (column == 0) horizontal / 2 else 0
            outRect.bottom = vertical
        }
    }

    private class NativeCatalogGridAdapter(
        private val onClick: (Video) -> Unit,
        private val onTouchDown: (Video) -> Unit
    ) : ListAdapter<Video, NativeCatalogGridAdapter.Holder>(DIFF) {
        companion object {
            private val DIFF = object : DiffUtil.ItemCallback<Video>() {
                override fun areItemsTheSame(oldItem: Video, newItem: Video) = oldItem.id == newItem.id
                override fun areContentsTheSame(oldItem: Video, newItem: Video) = oldItem == newItem
            }
        }

        class Holder(val card: LinearLayout, val poster: ImageView, val artTitle: TextView, val title: TextView) :
            RecyclerView.ViewHolder(card)

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder {
            val context = parent.context
            val card = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
            val width = (context.resources.displayMetrics.widthPixels -
                (28 * context.resources.displayMetrics.density).toInt() -
                (11 * context.resources.displayMetrics.density).toInt()) / 2
            val posterFrame = FrameLayout(context).apply {
                background = GradientDrawable().apply {
                    setColor(Color.rgb(28, 35, 48))
                    cornerRadius = 8f * context.resources.displayMetrics.density
                }
                clipToOutline = true
            }
            val poster = ImageView(context).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                setBackgroundColor(Color.rgb(28, 35, 48))
            }
            posterFrame.addView(poster, FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, width * 3 / 2, Gravity.TOP
            ))
            val artTitle = TextView(context).apply {
                setTextColor(Color.WHITE)
                textSize = 12f
                typeface = Typeface.DEFAULT_BOLD
                maxLines = 3
                ellipsize = android.text.TextUtils.TruncateAt.END
                gravity = Gravity.BOTTOM
                setPadding(dp(context, 9), dp(context, 8), dp(context, 9), dp(context, 11))
                background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(Color.TRANSPARENT, Color.argb(205, 8, 12, 20), Color.argb(245, 8, 12, 20)))
            }
            val artTitleParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                width * 9 / 16,
                Gravity.BOTTOM
            )
            posterFrame.addView(artTitle, artTitleParams)
            val play = TextView(context).apply {
                text = "▶"
                textSize = 14f
                setTextColor(Color.WHITE)
                gravity = Gravity.CENTER
                background = GradientDrawable().apply {
                    setColor(Color.rgb(229, 9, 20))
                    shape = GradientDrawable.OVAL
                }
            }
            posterFrame.addView(play, FrameLayout.LayoutParams(dp(context, 34), dp(context, 34), Gravity.BOTTOM or Gravity.END).apply {
                setMargins(0, 0, dp(context, 8), dp(context, 8))
            })
            card.addView(posterFrame, LinearLayout.LayoutParams(width, width * 3 / 2))
            val title = TextView(context).apply {
                setTextColor(Color.rgb(231, 235, 242))
                textSize = 13f
                typeface = Typeface.DEFAULT_BOLD
                maxLines = 2
                ellipsize = android.text.TextUtils.TruncateAt.END
                setPadding(dp(context, 1), dp(context, 8), dp(context, 1), 0)
            }
            card.addView(title)
            return Holder(card, poster, artTitle, title)
        }

        override fun onViewRecycled(holder: Holder) {
            NativePosterLoader.cancel(holder.poster)
            holder.poster.setImageDrawable(null)
            super.onViewRecycled(holder)
        }

        override fun onBindViewHolder(holder: Holder, position: Int) {
            val video = getItem(position)
            holder.title.text = video.title
            holder.artTitle.text = video.title
            val url = "https://i.ytimg.com/vi/" + video.id + "/maxresdefault.jpg"
            holder.poster.tag = url
            holder.poster.setImageDrawable(null)
            NativePosterLoader.load(holder.poster, url)
            // Começa a preparar exatamente o vídeo tocado, sem esperar o clique final.
            holder.card.setOnTouchListener { _, event ->
                if (event.actionMasked == MotionEvent.ACTION_DOWN) onTouchDown(video)
                false
            }
            holder.card.setOnClickListener { onClick(video) }
        }

        fun submit(next: List<Video>, onCommitted: (() -> Unit)? = null) {
            submitList(next.toList()) { onCommitted?.invoke() }
        }

        private fun dp(context: android.content.Context, value: Int) =
            (value * context.resources.displayMetrics.density).toInt()
    }

}

/** Cache de capas compartilhado com o catálogo WebView, com limites de memória e disco. */
private object NativePosterLoader {
    private const val MAX_IMAGE_BYTES = 8L * 1024L * 1024L
    private const val MAX_DISK_CACHE_BYTES = 200L * 1024L * 1024L
    private const val MAX_DECODE_DIMENSION = 720
    private val executor = Executors.newFixedThreadPool(2) { runnable ->
        Thread(runnable, "DORAMAX-native-posters").apply {
            isDaemon = true
            priority = Thread.NORM_PRIORITY - 1
        }
    }
    private val memory = object : LruCache<String, Bitmap>(20 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }
    private val pending = java.util.Collections.synchronizedMap(
        java.util.WeakHashMap<ImageView, java.util.concurrent.Future<*>>()
    )
    private val diskTrimLock = Any()
    @Volatile private var sharedCacheDirectory: File? = null

    fun load(view: ImageView, address: String) {
        cancel(view)
        view.tag = address
        memory.get(address)?.let {
            view.setImageBitmap(it)
            return
        }
        val appContext = view.context.applicationContext
        val task = executor.submit {
            val file = cacheFile(appContext, address)
            val bitmap = runCatching {
                if (isValidJpeg(file)) {
                    file.setLastModified(System.currentTimeMillis())
                    decode(file)
                } else {
                    file.delete()
                    runCatching { download(address, file) }
                    if (isValidJpeg(file)) decode(file)
                    else {
                        val fallbackAddress = address.replace("maxresdefault", "hqdefault")
                        val fallbackFile = cacheFile(appContext, fallbackAddress)
                        if (isValidJpeg(fallbackFile)) {
                            fallbackFile.setLastModified(System.currentTimeMillis())
                            decode(fallbackFile)
                        } else {
                            runCatching { download(fallbackAddress, fallbackFile) }
                            if (isValidJpeg(fallbackFile)) decode(fallbackFile) else null
                        }
                    }
                }
            }.getOrNull()
            if (bitmap != null && !Thread.currentThread().isInterrupted) {
                memory.put(address, bitmap)
                view.post {
                    if (view.tag == address) view.setImageBitmap(bitmap)
                }
            }
        }
        synchronized(pending) { pending[view] = task }
    }

    fun cancel(view: ImageView) {
        val task = synchronized(pending) { pending.remove(view) }
        task?.cancel(true)
        view.tag = null
    }

    fun cancelAll() {
        synchronized(pending) {
            pending.values.forEach { it.cancel(true) }
            pending.clear()
        }
    }

    fun onTrimMemory(level: Int) {
        if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
            val target = if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) 0
                else 5 * 1024 * 1024
            memory.trimToSize(target)
        }
        if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_COMPLETE) trimDiskCache()
    }

    private fun cacheFile(context: android.content.Context, address: String): File {
        val directory = File(context.filesDir, "doramax-thumbnail-cache")
        sharedCacheDirectory = directory
        val hash = MessageDigest.getInstance("SHA-256")
            .digest(address.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it.toInt() and 0xff) }
        return File(directory, hash + ".jpg")
    }

    private fun isValidJpeg(file: File): Boolean = runCatching {
        if (!file.isFile || file.length() < 4L || file.length() > MAX_IMAGE_BYTES) return@runCatching false
        file.inputStream().use { input ->
            val header = ByteArray(3)
            input.read(header) == 3 &&
                header[0] == 0xFF.toByte() && header[1] == 0xD8.toByte() && header[2] == 0xFF.toByte()
        }
    }.getOrDefault(false)

    private fun download(address: String, destination: File) {
        val uri = Uri.parse(address)
        if (uri.scheme != "https" || uri.host != "i.ytimg.com" ||
            !uri.path.orEmpty().startsWith("/vi/")) return
        val temporary = File(destination.parentFile, destination.name + "." +
            Thread.currentThread().id + ".tmp")
        var connection: HttpURLConnection? = null
        try {
            destination.parentFile?.mkdirs()
            connection = (URL(address).openConnection() as HttpURLConnection).apply {
                connectTimeout = 7000
                readTimeout = 9000
                instanceFollowRedirects = true
                setRequestProperty("Accept", "image/jpeg")
                setRequestProperty("User-Agent", "DORAMAX-GRATIS-Android")
            }
            if (connection.responseCode !in 200..299 ||
                connection.contentLengthLong > MAX_IMAGE_BYTES) return
            val contentType = connection.contentType?.substringBefore(';')?.trim()?.lowercase()
            if (contentType != "image/jpeg" && contentType != "image/jpg") return
            var total = 0L
            connection.inputStream.use { input ->
                FileOutputStream(temporary).use { output ->
                    val buffer = ByteArray(16 * 1024)
                    while (true) {
                        if (Thread.currentThread().isInterrupted) return
                        val count = input.read(buffer)
                        if (count < 0) break
                        total += count
                        if (total > MAX_IMAGE_BYTES) return
                        output.write(buffer, 0, count)
                    }
                }
            }
            if (total > 0L && isValidJpeg(temporary)) {
                if (!destination.exists()) temporary.renameTo(destination)
                destination.setLastModified(System.currentTimeMillis())
                trimDiskCache()
            }
        } finally {
            temporary.delete()
            connection?.disconnect()
        }
    }

    private fun decode(file: File): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / sample > MAX_DECODE_DIMENSION ||
            bounds.outHeight / sample > MAX_DECODE_DIMENSION) sample *= 2
        val options = BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.RGB_565
        }
        return BitmapFactory.decodeFile(file.absolutePath, options)
    }

    private fun trimDiskCache() {
        synchronized(diskTrimLock) {
            val cache = sharedCacheDirectory ?: return
            val files = cache.listFiles()?.filter { it.isFile && !it.name.endsWith(".tmp") } ?: return
            var total = files.sumOf { it.length() }
            if (total <= MAX_DISK_CACHE_BYTES) return
            for (entry in files.sortedBy { it.lastModified() }) {
                if (total <= MAX_DISK_CACHE_BYTES) break
                val size = entry.length()
                if (entry.delete()) total -= size
            }
        }
    }
}
