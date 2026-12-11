#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

/* ---------- WIFI ---------- */
const char* WIFI_NAME = "";
const char* WIFI_PASSWORD = "";

void connectWIFI() {
  delay(500);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);

  Serial.print("Connecting to WiFi");
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED) {
    delay(1000);
    Serial.println("Connecting...");

    // If no connection after 25 seconds, print status and try again.
    if (millis() - start > 25000) {
      Serial.printf("\nFailed, status=%d, retrying\n", WiFi.status());
      WiFi.disconnect(true);
      delay(500);
      WiFi.mode(WIFI_STA);
      WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
      start = millis();
    }
  }

  Serial.print("\nConnected, IP: ");
  Serial.println(WiFi.localIP());
}

/* ---------- RPLIDAR ---------- */
const int BUTTON_PIN = 0;
const int MOTOR_PIN = 4;
const int LIDAR_RX_PIN = 16;
const int LIDAR_TX_PIN = 17;

const unsigned long SCAN_MS = 5000; // 5 second scan
const int MAX_POINTS = 12000; // ~60kb
const int MIN_QUALITY = 5;
const int CHUNK_POINTS = 1500; // ~7.5kb per POST

HardwareSerial lidar(2);

struct __attribute__((packed)) Point {
  uint16_t angle;
  uint16_t distMm;
  uint8_t rev;
};

Point* points = nullptr;
int numPoints = 0;
int numRevs = 0;
unsigned long durationMs = 0;
unsigned long scanT0 = 0;
uint8_t packetIndex = 0;

void stopLidar() {
  lidar.write(0xA5);
  lidar.write(0x25);
  delay(100);
  while (lidar.available()) lidar.read();
}

bool startLidarScan() {
  stopLidar();
  lidar.write(0xA5);
  lidar.write(0x20);

  uint8_t desc[7];
  size_t n = lidar.readBytes(desc, 7);
  Serial.printf("Descriptor: %u bytes:", (unsigned)n);
  for (size_t i = 0; i < n; i++) Serial.printf(" %02X", desc[i]);
  Serial.println();

  return n == 7 && desc[0] == 0xA5 && desc[1] == 0x5A;
}

bool readPacket(uint8_t* pkt) {
  static uint8_t buf[5];
  while (lidar.available()) {
    uint8_t b = lidar.read();
    if (packetIndex == 0) {
      if (((b >> 1) & 1) == (b & 1)) continue;
    } else if (packetIndex == 1) {
      if (!(b & 1)) { packetIndex = 0; continue; }
    }
    buf[packetIndex++] = b;
    if (packetIndex == 5) {
      packetIndex = 0;
      memcpy(pkt, buf, 5);
      return true;
    }
  }
  return false;
}

bool runScan() {
  numPoints = 0;

  digitalWrite(MOTOR_PIN, HIGH);
  delay(1500);                                   // let the motor spin up

  if (!startLidarScan()) {
    Serial.println("Lidar did not respond");
    digitalWrite(MOTOR_PIN, LOW);
    return false;
  }

  packetIndex = 0;
  int rev = -1;
  unsigned long tEnd = 0;
  unsigned long deadline = millis() + SCAN_MS + 3000;

  while (millis() < deadline) {
    uint8_t p[5];
    if (!readPacket(p)) { delay(1); continue; }

    if (p[0] & 1) {                              // start of a new revolution
      if (rev >= 0 && millis() - scanT0 >= SCAN_MS) {
        tEnd = millis();
        break;                                   // stop on a revolution boundary
      }
      if (rev < 0) scanT0 = millis();
      rev++;
    }
    if (rev < 0 || rev > 255) continue;          // wait for first full revolution

    uint8_t quality = p[0] >> 2;
    uint16_t angleQ6 = (((uint16_t)p[2] << 8) | p[1]) >> 1;
    uint16_t distQ2 = ((uint16_t)p[4] << 8) | p[3];
    uint16_t distMm = distQ2 >> 2;

    if (distMm == 0 || quality < MIN_QUALITY) continue;
    if (numPoints >= MAX_POINTS) continue;

    points[numPoints].angle = (uint32_t)angleQ6 * 25 / 16;   // /64 * 100
    points[numPoints].distMm = distMm;
    points[numPoints].rev = rev;
    numPoints++;
  }

  stopLidar();
  digitalWrite(MOTOR_PIN, LOW);

  if (tEnd == 0) {
    Serial.println("Scan timed out");
    return false;
  }

  durationMs = tEnd - scanT0;
  numRevs = rev + 1;
  Serial.printf("Scan done: %d points, %d revs, %lu ms\n", numPoints, numRevs, durationMs);
  return true;
}

/* ---------- API (POST lidar data) ---------- */
const char* POST_URL = "https://unrwalkingmap.com/data/";
const char* API_KEY = "";
const char* SENSOR = "test";

bool postChunk(const uint8_t* data, size_t len, uint32_t scanId, int chunk, int chunks) {
  WiFiClientSecure client;
  client.setInsecure();

  HTTPClient http;
  http.setTimeout(10000);
  if (!http.begin(client, POST_URL)) return false;

  http.addHeader("Content-Type", "application/octet-stream");
  http.addHeader("X-Api-Key", API_KEY);
  http.addHeader("X-Sensor", SENSOR);
  http.addHeader("X-Scan-Id", String(scanId, HEX));
  http.addHeader("X-Chunk", String(chunk));
  http.addHeader("X-Chunks", String(chunks));
  http.addHeader("X-Revs", String(numRevs));
  http.addHeader("X-Duration-Ms", String(durationMs));
  http.addHeader("X-Elapsed-Ms", String(millis() - scanT0));   // server uses this to find scan start

  int code = http.POST((uint8_t*)data, len);
  Serial.printf("Chunk %d/%d (%u bytes) -> %d\n", chunk + 1, chunks, (unsigned)len, code);
  http.end();
  return code == 201;
}

bool uploadScan() {
  uint32_t scanId = esp_random();
  int chunks = (numPoints + CHUNK_POINTS - 1) / CHUNK_POINTS;

  for (int c = 0; c < chunks; c++) {
    int start = c * CHUNK_POINTS;
    int count = min(CHUNK_POINTS, numPoints - start);

    bool ok = false;
    for (int attempt = 0; attempt < 3 && !ok; attempt++) {
      ok = postChunk((uint8_t*)&points[start], count * sizeof(Point), scanId, c, chunks);
    }
    if (!ok) return false;
  }
  return true;
}

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(MOTOR_PIN, OUTPUT);
  digitalWrite(MOTOR_PIN, LOW);

  points = (Point*)malloc(MAX_POINTS * sizeof(Point));
  if (!points) {
    Serial.println("Out of memory");
    while (true) delay(1000);
  }

  lidar.setRxBufferSize(4096);
  lidar.setTimeout(1000);
  lidar.begin(115200, SERIAL_8N1, LIDAR_RX_PIN, LIDAR_TX_PIN);

  WiFi.persistent(false);
  connectWIFI();
  Serial.println("Ready. Press BOOT to scan.");
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) connectWIFI();

  if (digitalRead(BUTTON_PIN) == LOW) {
    delay(30);
    if (digitalRead(BUTTON_PIN) == LOW) {
      if (runScan()) uploadScan();
      while (digitalRead(BUTTON_PIN) == LOW) delay(10);
    }
  }
}