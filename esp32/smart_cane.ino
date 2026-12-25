#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>

const char* ssid = "Smart_Cane";
const char* password = "Cane12345";

#define TRIG_PIN 16
#define ECHO_PIN 17
#define MOTOR_PIN 4

const float ALERT_DISTANCE = 60.0;
const unsigned long READ_INTERVAL_MS = 120; // قراءة جديدة كل 120ms تقريباً
const byte DNS_PORT = 53;

DNSServer dnsServer;
WebServer server(80);

float distanceCM = -1.0;
bool obstacleDetected = false;
bool motorState = false;
uint32_t readingSeq = 0;
volatile bool newReadingFlag = false;

float readDistanceOnce() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(3);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);

  unsigned long duration = pulseIn(ECHO_PIN, HIGH, 30000);
  if (duration == 0) return -1.0;
  float cm = (duration * 0.0343f) / 2.0f;
  if (cm < 2.0f || cm > 450.0f) return -1.0;
  return cm;
}

void sendCorsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "*");
}

String buildJsonPayload() {
  String json = "{";
  json += "\"seq\":" + String(readingSeq);
  json += ",\"distance\":" + String(distanceCM, 1);
  json += ",\"obstacle\":" + String(obstacleDetected ? "true" : "false");
  json += ",\"motor\":" + String(motorState ? "true" : "false");
  json += "}";
  return json;
}

void handleRoot() {
  sendCorsHeaders();
  static const char PAGE[] PROGMEM = R"rawliteral(
<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>العصا الذكية - بث مباشر</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #111; color: #fff; text-align: center; padding: 24px; }
    .card { max-width: 440px; margin: auto; background: #1e293b; padding: 22px; border-radius: 16px; }
    .val { font-size: 2.4rem; font-weight: 700; margin: 12px 0; }
    .meta { color: #cbd5e1; font-size: 0.95rem; margin-top: 10px; }
    .danger { color: #f87171; }
    .safe { color: #4ade80; }
  </style>
</head>
<body>
  <div class="card">
    <h2>العصا الذكية - تحديث مع كل قراءة</h2>
    <div>المسافة الحالية</div>
    <div class="val" id="dist">--</div>
    <div>العائق: <strong id="obs">--</strong> | الاهتزاز: <strong id="motor">--</strong></div>
    <div class="meta">رقم القراءة: <span id="seq">0</span> | الحالة: <span id="conn">جاري الاتصال...</span></div>
  </div>

  <script>
    let lastSeq = -1;
    const distEl = document.getElementById("dist");
    const obsEl = document.getElementById("obs");
    const motorEl = document.getElementById("motor");
    const seqEl = document.getElementById("seq");
    const connEl = document.getElementById("conn");

    function renderReading(d) {
      if (d.seq === lastSeq) return;
      lastSeq = d.seq;

      distEl.textContent = d.distance >= 0 ? d.distance.toFixed(1) + " سم" : "لا قراءة";
      obsEl.textContent = d.obstacle ? "قريب" : "آمن";
      obsEl.className = d.obstacle ? "danger" : "safe";
      motorEl.textContent = d.motor ? "يعمل" : "متوقف";
      seqEl.textContent = d.seq;
    }

    function connectStream() {
      const es = new EventSource("/stream");
      es.onopen = () => { connEl.textContent = "بث مباشر متصل"; };
      es.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          renderReading(data);
        } catch (_) {}
      };
      es.onerror = () => {
        connEl.textContent = "إعادة الاتصال...";
        es.close();
        setTimeout(connectStream, 1000);
      };
    }

    // قراءة أولية فورية ثم بدء البث المباشر
    fetch("/status", { cache: "no-store" })
      .then(r => r.json())
      .then(renderReading)
      .catch(() => {});
    connectStream();
  </script>
</body>
</html>
)rawliteral";
  server.send_P(200, "text/html; charset=utf-8", PAGE);
}

void handleStatus() {
  sendCorsHeaders();
  server.send(200, "application/json", buildJsonPayload());
}

void handleStream() {
  WiFiClient client = server.client();
  client.println("HTTP/1.1 200 OK");
  client.println("Content-Type: text/event-stream; charset=utf-8");
  client.println("Cache-Control: no-cache");
  client.println("Connection: keep-alive");
  client.println("Access-Control-Allow-Origin: *");
  client.println();

  uint32_t sentSeq = 0;
  unsigned long lastKeepAlive = millis();

  while (client.connected()) {
    dnsServer.processNextRequest();
    server.handleClient();

    if (readingSeq != sentSeq) {
      sentSeq = readingSeq;
      client.print("data: ");
      client.print(buildJsonPayload());
      client.print("\n\n");
      client.flush();
      lastKeepAlive = millis();
    } else if (millis() - lastKeepAlive > 5000) {
      client.print(": keepalive\n\n");
      client.flush();
      lastKeepAlive = millis();
    }
    delay(10);
  }
}

void setup() {
  Serial.begin(9600);
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(MOTOR_PIN, OUTPUT);
  digitalWrite(MOTOR_PIN, LOW);
  digitalWrite(TRIG_PIN, LOW);

  WiFi.mode(WIFI_AP);
  WiFi.softAP(ssid, password);

  IPAddress apIP = WiFi.softAPIP();
  dnsServer.start(DNS_PORT, "*", apIP);

  server.on("/", handleRoot);
  server.on("/status", handleStatus);
  server.on("/stream", handleStream);
  server.on("/generate_204", handleRoot);
  server.on("/hotspot-detect.html", handleRoot);
  server.onNotFound(handleRoot);

  server.begin();
  Serial.println("Smart Cane SSE Server ready: " + apIP.toString());
}

void loop() {
  dnsServer.processNextRequest();
  server.handleClient();

  static unsigned long lastRead = 0;
  if (millis() - lastRead >= READ_INTERVAL_MS) {
    lastRead = millis();

    distanceCM = readDistanceOnce();
    obstacleDetected = (distanceCM > 0 && distanceCM <= ALERT_DISTANCE);
    motorState = obstacleDetected;
    digitalWrite(MOTOR_PIN, motorState ? HIGH : LOW);

    readingSeq++;
    newReadingFlag = true;
  }
}