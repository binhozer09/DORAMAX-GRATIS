package com.meuplayer.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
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

/** Piloto isolado do catálogo nativo. A tela WebView original continua intacta. */
// Validacao executada com o fluxo de recuperacao automatica da compilacao.
class NativeCatalogPilotActivity : AppCompatActivity() {
    private lateinit var adapter: NativeCatalogGridAdapter
    private lateinit var allVideos: List<Video>

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(8, 9, 13)
        window.navigationBarColor = Color.BLACK
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)

        allVideos = parseVideos(intent.getStringExtra(EXTRA_VIDEOS).orEmpty())
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(8, 9, 13))
        }

        val toolbar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(8), dp(16), dp(8))
        }
        val back = TextView(this).apply {
            text = "‹"
            textSize = 34f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            background = rounded(Color.rgb(35, 35, 39), dp(22).toFloat())
            layoutParams = LinearLayout.LayoutParams(dp(42), dp(42)).apply { marginEnd = dp(12) }
            setOnClickListener { finish() }
            contentDescription = "Voltar"
        }
        val heading = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        heading.addView(TextView(this).apply {
            text = "DORAMAX GRÁTIS"
            textSize = 11f
            setTextColor(Color.rgb(229, 9, 20))
            typeface = Typeface.DEFAULT_BOLD
        })
        heading.addView(TextView(this).apply {
            text = "Todos os doramas"
            textSize = 20f
            setTextColor(Color.WHITE)
            typeface = Typeface.DEFAULT_BOLD
        })
        toolbar.addView(back)
        toolbar.addView(heading, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(toolbar)

        val search = EditText(this).apply {
            hint = "Pesquisar dorama..."
            setHintTextColor(Color.rgb(155, 160, 170))
            setTextColor(Color.WHITE)
            textSize = 14f
            setSingleLine(true)
            setPadding(dp(13), 0, dp(13), 0)
            background = rounded(Color.rgb(24, 27, 34), dp(9).toFloat())
        }
        root.addView(search, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(44)
        ).apply { setMargins(dp(14), dp(4), dp(14), dp(12)) })

        adapter = NativeCatalogGridAdapter { video ->
            setResult(RESULT_OK, intent.putExtra(RESULT_VIDEO_ID, video.id))
            finish()
        }
        val grid = RecyclerView(this).apply {
            layoutManager = GridLayoutManager(this@NativeCatalogPilotActivity, 2)
            adapter = this@NativeCatalogPilotActivity.adapter
            setPadding(dp(14), 0, dp(14), dp(20))
            clipToPadding = false
            setHasFixedSize(true)
            itemAnimator = null
            overScrollMode = View.OVER_SCROLL_NEVER
        }
        grid.addItemDecoration(GridGapDecoration(dp(11), dp(17)))
        root.addView(grid, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        ))
        setContentView(root)

        adapter.submit(allVideos)
        search.addTextChangedListener(object : TextWatcher {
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
        private val onClick: (Video) -> Unit
    ) : ListAdapter<Video, NativeCatalogGridAdapter.Holder>(DIFF) {
        companion object {
            private val DIFF = object : DiffUtil.ItemCallback<Video>() {
                override fun areItemsTheSame(oldItem: Video, newItem: Video) = oldItem.id == newItem.id
                override fun areContentsTheSame(oldItem: Video, newItem: Video) = oldItem == newItem
            }
        }

        class Holder(val card: LinearLayout, val poster: ImageView, val title: TextView) :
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
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            ))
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
            return Holder(card, poster, title)
        }

        override fun onBindViewHolder(holder: Holder, position: Int) {
            val video = getItem(position)
            holder.title.text = video.title
            val url = "https://i.ytimg.com/vi/" + video.id + "/hqdefault.jpg"
            holder.poster.tag = url
            holder.poster.setImageDrawable(null)
            NativePosterLoader.load(holder.poster, url)
            holder.card.setOnClickListener { onClick(video) }
        }

        fun submit(next: List<Video>) {
            submitList(next.toList())
        }

        private fun dp(context: android.content.Context, value: Int) =
            (value * context.resources.displayMetrics.density).toInt()
    }

    companion object {
        const val EXTRA_VIDEOS = "native_catalog_videos"
        const val RESULT_VIDEO_ID = "native_catalog_video_id"
    }
}

/** Carregador pequeno, limitado a duas conexões e com cache de disco compartilhado por URL. */
private object NativePosterLoader {
    private val executor = Executors.newFixedThreadPool(2)
    private val memory = object : LruCache<String, Bitmap>(20 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }

    fun load(view: ImageView, address: String) {
        memory.get(address)?.let { view.setImageBitmap(it); return }
        executor.execute {
            val file = cacheFile(view, address)
            val bitmap = runCatching {
                if (file.isFile && file.length() > 0L) {
                    BitmapFactory.decodeFile(file.absolutePath)
                } else {
                    val connection = (URL(address).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 7000
                        readTimeout = 9000
                        instanceFollowRedirects = true
                        setRequestProperty("User-Agent", "DORAMAX-GRATIS-Android")
                    }
                    try {
                        if (connection.responseCode !in 200..299) return@runCatching null
                        val bytes = connection.inputStream.use { it.readBytes() }
                        if (bytes.isEmpty() || bytes.size > 8 * 1024 * 1024) return@runCatching null
                        file.parentFile?.mkdirs()
                        val temp = File(file.parentFile, file.name + ".tmp")
                        FileOutputStream(temp).use { it.write(bytes) }
                        temp.renameTo(file)
                        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    } finally {
                        connection.disconnect()
                    }
                }
            }.getOrNull()
            if (bitmap != null) {
                memory.put(address, bitmap)
                view.post { if (view.tag == address) view.setImageBitmap(bitmap) }
            }
        }
    }

    private fun cacheFile(view: ImageView, address: String): File {
        val directory = File(view.context.filesDir, "doramax-thumbnail-cache")
        val hash = MessageDigest.getInstance("SHA-256")
            .digest(address.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it.toInt() and 0xff) }
        return File(directory, hash + ".jpg")
    }
}
