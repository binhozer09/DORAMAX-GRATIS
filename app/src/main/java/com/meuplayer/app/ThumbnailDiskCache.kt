package com.meuplayer.app

import android.content.Context
import android.net.Uri
import android.util.Log
import android.webkit.WebResourceResponse
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Cache persistente único para capas do catálogo.
 * Cache hit: responde diretamente do disco.
 * Cache miss: deixa o WebView carregar normalmente e aquece o cache em segundo plano,
 * sem bloquear a requisição do WebView por vários segundos.
 */
internal class ThumbnailDiskCache(context: Context) {
    // Capas ficam em filesDir para o Android não apagar o cache em uma limpeza automática.
    // Migra as miniaturas que já estavam no cacheDir, sem obrigar o usuário a baixá-las novamente.
    private val directory = persistentDirectory(context)
    private val downloadsInFlight = ConcurrentHashMap.newKeySet<String>()
    // Duas tarefas simultâneas evitam uma fila longa de capas, sem saturar a rede.
    private val downloadExecutor = Executors.newFixedThreadPool(2) { runnable ->
        Thread(runnable, "DORAMAX-thumbnail-cache").apply {
            isDaemon = true
            priority = Thread.NORM_PRIORITY - 1
        }
    }

    fun intercept(uri: Uri): WebResourceResponse? {
        val extension = supportedExtension(uri) ?: return null
        val cacheFile = File(directory, "${sha256(uri.toString())}.$extension")
        if (cacheFile.isFile && cacheFile.length() > 0L) {
            if (isValidImage(cacheFile, extension)) {
                cacheFile.setLastModified(System.currentTimeMillis())
                return response(cacheFile, mimeType(extension))
            }
            // Remove miniaturas antigas negociadas como WebP e salvas com extensão .jpg.
            Log.w(TAG, "Miniatura em cache com formato inválido; baixando novamente: $uri")
            cacheFile.delete()
        }
        warmCache(uri, cacheFile)
        return null
    }

    private fun supportedExtension(uri: Uri): String? {
        val host = uri.host?.lowercase() ?: return null
        val path = uri.path.orEmpty()
        val extension = path.substringAfterLast('.', "").lowercase()
        return extension.takeIf {
            uri.scheme == "https" && host == IMAGE_HOST &&
                path.startsWith("/vi/") && it in SUPPORTED_EXTENSIONS
        }
    }

    private fun warmCache(uri: Uri, cacheFile: File) {
        val key = cacheFile.name
        if (!downloadsInFlight.add(key)) return
        downloadExecutor.execute {
            val temporaryFile = File(directory, "${cacheFile.name}.${Thread.currentThread().id}.${System.nanoTime()}.tmp")
            var connection: HttpURLConnection? = null
            try {
                connection = (URL(uri.toString()).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8_000
                    readTimeout = 12_000
                    instanceFollowRedirects = true
                    // Evita gravar bytes WebP/AVIF em arquivos .jpg.
                    setRequestProperty("Accept", when (supportedExtension(uri)) {
                        "png" -> "image/png"
                        "gif" -> "image/gif"
                        "webp" -> "image/webp"
                        else -> "image/jpeg"
                    })
                    setRequestProperty("User-Agent", "DORAMAX-GRATIS-Android")
                }
                if (connection.responseCode !in 200..299) return@execute
                val contentType = connection.contentType?.substringBefore(';')?.trim()?.lowercase() ?: return@execute
                if (contentType != mimeType(supportedExtension(uri) ?: return@execute) ||
                    connection.contentLengthLong > MAX_IMAGE_BYTES) return@execute
                var totalBytes = 0L
                connection.inputStream.use { input ->
                    FileOutputStream(temporaryFile).use { output ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            totalBytes += count
                            if (totalBytes > MAX_IMAGE_BYTES) throw IllegalStateException("Miniatura excede o limite permitido")
                            output.write(buffer, 0, count)
                        }
                    }
                }
                if (totalBytes > 0L && !cacheFile.isFile && temporaryFile.renameTo(cacheFile)) {
                    cacheFile.setLastModified(System.currentTimeMillis())
                    trimToLimit()
                }
            } catch (error: Exception) {
                Log.d(TAG, "Falha ao aquecer cache; WebView fará o carregamento normal", error)
            } finally {
                temporaryFile.delete()
                connection?.disconnect()
                downloadsInFlight.remove(key)
            }
        }
    }

    private fun isValidImage(file: File, extension: String): Boolean {
        return runCatching {
            file.inputStream().use { input ->
                val header = ByteArray(12)
                val count = input.read(header)
                when (extension) {
                    "jpg", "jpeg" -> count >= 3 &&
                        header[0] == 0xFF.toByte() &&
                        header[1] == 0xD8.toByte() &&
                        header[2] == 0xFF.toByte()
                    "png" -> count >= 8 &&
                        header.copyOfRange(0, 8).contentEquals(
                            byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
                        )
                    "gif" -> count >= 4 && String(header, 0, 4, Charsets.US_ASCII) == "GIF8"
                    "webp" -> count >= 12 &&
                        String(header, 0, 4, Charsets.US_ASCII) == "RIFF" &&
                        String(header, 8, 4, Charsets.US_ASCII) == "WEBP"
                    else -> false
                }
            }
        }.getOrDefault(false)
    }

    private fun response(file: File, mime: String): WebResourceResponse? =
        runCatching { WebResourceResponse(mime, null, FileInputStream(file)) }
            .onFailure { Log.w(TAG, "Falha ao abrir miniatura em cache", it) }
            .getOrNull()

    private fun trimToLimit() {
        synchronized(trimLock) {
            val files = directory.listFiles()?.filter { it.isFile && !it.name.endsWith(".tmp") } ?: return
            var totalBytes = files.sumOf { it.length() }
            if (totalBytes <= MAX_CACHE_BYTES) return
            for (file in files.sortedBy { it.lastModified() }) {
                if (totalBytes <= MAX_CACHE_BYTES) break
                val size = file.length()
                if (file.delete()) totalBytes -= size
            }
        }
    }

    private fun sha256(value: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }
    }

    private fun mimeType(extension: String): String = when (extension) {
        "webp" -> "image/webp"
        "png" -> "image/png"
        "gif" -> "image/gif"
        else -> "image/jpeg"
    }

    companion object {
        private fun persistentDirectory(context: Context): File {
            val target = File(context.filesDir, "doramax-thumbnail-cache").apply { mkdirs() }
            val previous = File(context.cacheDir, "doramax-thumbnail-cache")
            if (previous.isDirectory) {
                previous.listFiles()?.forEach { source ->
                    if (!source.isFile || source.name.endsWith(".tmp")) return@forEach
                    val destination = File(target, source.name)
                    if (!destination.exists()) {
                        runCatching {
                            source.copyTo(destination, overwrite = false)
                            destination.setLastModified(source.lastModified())
                        }.onFailure { Log.w(TAG, "Falha ao migrar miniatura já salva", it) }
                    }
                }
            }
            return target
        }

        private const val TAG = "DORAMAX_CACHE"
        private const val IMAGE_HOST = "i.ytimg.com"
        private const val MAX_CACHE_BYTES = 200L * 1024L * 1024L
        private const val MAX_IMAGE_BYTES = 8L * 1024L * 1024L
        private val SUPPORTED_EXTENSIONS = setOf("jpg", "jpeg", "png", "webp", "gif")
        private val trimLock = Any()
    }
}
