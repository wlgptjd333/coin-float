package com.coinfloat.app.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.coinfloat.app.ui.theme.Cf

/** Dialogs opened from the settings and home screens. Long legal texts are assets so they can change without code. */
enum class InfoSheet { LICENSES, PRIVACY, STABILITY, PERMISSION }

// "# " starts a heading, "• " a bullet, an empty line a new paragraph (see DocText).
const val STABILITY_HELP = """폰의 절전 기능이 플로팅 창을 끌 수 있어요. 아래 설정을 한 번만 해 두시면 돼요.

# 배터리 제한 없애기
앱 정보 › 배터리 › 제한 없음

# 권한이 저절로 꺼지지 않게 하기
앱 정보 › 사용하지 않는 앱 권한 삭제 끄기

# 제한된 설정 허용하기
앱 정보 › 오른쪽 위 ⋮ › 제한된 설정 허용

# 삼성: 절전 예외 앱에 추가하기
설정 › 디바이스 케어 › 배터리 › 백그라운드 사용 제한 › 절전 예외 앱 › CoinFloat 추가

# 배터리 아끼기
• 시세 갱신 간격이 길수록 배터리를 덜 써요.
• 플로팅 창을 숨기거나 화면을 끄면 시세도 받지 않아요."""

const val PERMISSION_HELP = """'다른 앱 위에 표시' 스위치가 회색이면 이렇게 풀 수 있어요.

# 1. 앱 정보 열기
설정 › 앱 › CoinFloat

# 2. 제한된 설정 허용하기
오른쪽 위 ⋮ › 제한된 설정 허용

# 3. 권한 켜기
홈으로 돌아와 '권한 허용'을 누르고 '다른 앱 위에 표시'를 켜 주세요."""

private val DOC_HEADING = Regex("^(# |■ |\\d+\\. )")

/** Plain text laid out for reading: headings in bold with room above them, bullets with a hanging indent. */
@Composable
private fun DocText(body: String) {
    Column {
        var gap = 0.dp
        body.lines().map { it.trim() }.forEach { line ->
            when {
                line.isEmpty() -> gap = 12.dp
                DOC_HEADING.containsMatchIn(line) -> {
                    Text(
                        line.removePrefix("# ").removePrefix("■ "),
                        Modifier.padding(top = if (gap > 0.dp) 22.dp else 0.dp, bottom = 4.dp).semantics { heading() },
                        style = MaterialTheme.typography.titleSmall.copy(fontSize = 15.sp, lineHeight = 22.sp),
                        color = Cf.Text
                    )
                    gap = 0.dp
                }
                line.startsWith("• ") || line.startsWith("- ") -> {
                    Row(Modifier.padding(top = if (gap > 0.dp) gap else 4.dp)) {
                        Text("•", Modifier.padding(end = 8.dp), style = DOC_BODY)
                        Text(line.drop(2), style = DOC_BODY)
                    }
                    gap = 0.dp
                }
                else -> {
                    Text(line, Modifier.padding(top = gap), style = DOC_BODY)
                    gap = 0.dp
                }
            }
        }
    }
}

private val DOC_BODY = TextStyle(fontSize = 15.sp, lineHeight = 24.sp)

@Composable
fun InfoDialog(sheet: InfoSheet, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val (title, body) = when (sheet) {
        InfoSheet.STABILITY -> "플로팅 창이 자꾸 꺼질 때" to STABILITY_HELP
        InfoSheet.PERMISSION -> "허용이 안 될 때" to PERMISSION_HELP
        InfoSheet.LICENSES, InfoSheet.PRIVACY -> {
            val asset = when (sheet) {
                InfoSheet.PRIVACY -> "privacy.txt"
                else -> "licenses.txt"
            }
            val text by androidx.compose.runtime.produceState(initialValue = "", asset) {
                value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                    runCatching { context.assets.open(asset).bufferedReader().use { it.readText() } }
                        .getOrDefault("문서를 불러오지 못했어요.")
                }
            }
            when (sheet) {
                InfoSheet.PRIVACY -> "개인정보 처리방침"
                else -> "오픈소스 라이선스"
            } to text
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Cf.Surface,
        titleContentColor = Cf.Text,
        textContentColor = Cf.TextMuted,
        title = { Text(title, style = MaterialTheme.typography.titleLarge) },
        text = {
            if (body.isEmpty()) {
                Box(Modifier.fillMaxWidth().padding(vertical = 24.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(Modifier.size(24.dp), color = Cf.Accent, strokeWidth = 2.dp)
                }
            } else {
                Column(modifier = Modifier.heightIn(max = 560.dp).verticalScroll(rememberScrollState())) {
                    DocText(body.removePrefix(title).removePrefix("CoinFloat $title").trim())
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("확인", color = Cf.Accent) } },
        dismissButton = if (sheet == InfoSheet.STABILITY || sheet == InfoSheet.PERMISSION) ({
            TextButton(onClick = {
                runCatching {
                    context.startActivity(
                        android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:${context.packageName}"))
                    )
                }
            }) { Text("앱 정보 열기", color = Cf.TextMuted) }
        }) else null
    )
}
