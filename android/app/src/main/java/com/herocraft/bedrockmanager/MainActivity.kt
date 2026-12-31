package com.herocraft.bedrockmanager

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val Navy = Color(0xFF0B1220)
private val Panel = Color(0xFF151F31)
private val Gold = Color(0xFFD6AD55)
private val Muted = Color(0xFF9AA8BC)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { BedrockManagerApp() }
    }
}

@Composable
private fun BedrockManagerApp() {
    var connected by remember { mutableStateOf(false) }
    MaterialTheme(
        colorScheme = darkColorScheme(
            background = Navy,
            surface = Panel,
            primary = Gold,
            onBackground = Color.White,
            onSurface = Color.White
        )
    ) {
        Column(
            modifier = Modifier.fillMaxSize().background(Navy).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp)
        ) {
            Text("BEDROCK", color = Gold, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            Text("Server Manager", color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.Bold)
            Text("Your server. Your control.", color = Muted, fontSize = 14.sp)
            Card(colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(20.dp)) {
                Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("SERVER STATUS", color = Muted, fontSize = 12.sp, modifier = Modifier.weight(1f))
                        Text(if (connected) "AGENT CONNECTED" else "NOT CONNECTED", color = if (connected) Gold else Muted, fontSize = 11.sp)
                    }
                    Text("Waiting for host agent", color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.SemiBold)
                    Text("Connect the app to the private agent address to view live server data.", color = Muted, fontSize = 13.sp)
                }
            }
            Text("CONTROL CENTER", color = Gold, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                ControlTile("Start", Modifier.weight(1f))
                ControlTile("Stop", Modifier.weight(1f))
                ControlTile("Restart", Modifier.weight(1f))
            }
            Card(colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(18.dp)) {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Next: secure connection", color = Color.White, fontWeight = FontWeight.SemiBold)
                    Text("The next build will add private-agent pairing, live status, settings, console, backups and Bedrock add-on management.", color = Muted, fontSize = 13.sp)
                }
            }
            Spacer(Modifier.weight(1f))
            Text("VERSION 0.1.0 • PRIVATE OWNER BUILD", color = Muted, fontSize = 10.sp)
        }
    }
}

@Composable
private fun ControlTile(label: String, modifier: Modifier = Modifier) {
    Card(modifier = modifier, colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(14.dp)) {
        Box(Modifier.fillMaxWidth().padding(vertical = 18.dp), contentAlignment = Alignment.Center) {
            Text(label, color = Gold, fontWeight = FontWeight.Bold)
        }
    }
}
