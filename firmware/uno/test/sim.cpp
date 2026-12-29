// Runs the real Uno sketch on a PC with simulated pins, echoes, battery and serial port. Driven by test_uno.py.
// Input lines (stdin):
//   RUN <ms>              advance time, calling loop() every millisecond
//   LINE <mask>           line array, bit 2 = left channel, bit 0 = right, 1 = on tape
//   DIST <f> <l> <r>      ultrasonic distances in cm, -1 = no echo
//   BATT <volts>          motor pack voltage (before the 10k/10k divider)
//   SEND <text>           bytes the Pi sends (a newline is added)
//   PWM                   print "PWM <left> <right>" (ENA, ENB duty)
// Output: every line the Uno sends, prefixed with "> "; a line with a single "." ends each step.
#include "Arduino.h"
#include "EEPROM.h"
#include "avr/wdt.h"

namespace sim {
uint32_t now_us = 0;
int pin_out[20], pin_in[20], analog_in[20];
std::deque<char> rx;
std::string tx;
int wdt_feeds = 0;
}
HardwareSerial Serial;
EEPROMClass EEPROM;
uint8_t PCICR, PCMSK0, PCMSK1;

#include "../hydrorover_uno/hydrorover_uno.ino"

namespace sim {
int dist[3] = {100, 100, 100};
struct Edge { uint32_t at; uint8_t sensor; int level; };
std::deque<Edge> edges;
void on_digital_write(uint8_t pin, int value) {
  for (uint8_t i = 0; i < 3; i++)
    if (pin == TRIG[i] && value == LOW && dist[i] >= 0) {   // falling edge of the trigger pulse
      uint32_t rise = now_us + 460;
      edges.push_back({rise, i, HIGH});
      edges.push_back({rise + (uint32_t)dist[i] * 58, i, LOW});
    }
}
void set_line(int mask) {
  for (int i = 0; i < LINE_N; i++) pin_in[LINE_PINS[i]] = (mask >> (LINE_N - 1 - i)) & 1 ? (LINE_BLACK_IS_HIGH ? HIGH : LOW)
                                                                          : (LINE_BLACK_IS_HIGH ? LOW : HIGH);
}
void set_battery(float v) { analog_in[A5] = (int)(v / BATTERY_DIVIDER / 5.0f * 1023.0f + 0.5f); }
void run(int ms) {
  for (int k = 0; k < ms; k++) {
    uint32_t end = now_us + 1000;
    while (!edges.empty() && edges.front().at <= end) {
      Edge e = edges.front(); edges.pop_front();
      if (e.at > now_us) now_us = e.at;
      pin_in[ECHO[e.sensor]] = e.level;
      if (ECHO[e.sensor] == A1) PCINT1_vect(); else PCINT0_vect();
    }
    now_us = end;
    loop();
  }
}
void flush() {
  size_t p;
  while ((p = tx.find('\n')) != std::string::npos) { printf("> %s\n", tx.substr(0, p).c_str()); tx.erase(0, p + 1); }
  fflush(stdout);
}
}

int main() {
  sim::set_line(0b010);              // centred on the line
  sim::set_battery(7.4f);
  setup();
  sim::flush();
  char buf[2048];
  while (fgets(buf, sizeof buf, stdin)) {
    buf[strcspn(buf, "\r\n")] = 0;
    if (!strncmp(buf, "RUN ", 4)) sim::run(atoi(buf + 4));
    else if (!strncmp(buf, "LINE ", 5)) sim::set_line(atoi(buf + 5));
    else if (!strncmp(buf, "DIST ", 5)) sscanf(buf + 5, "%d %d %d", &sim::dist[0], &sim::dist[1], &sim::dist[2]);
    else if (!strncmp(buf, "BATT ", 5)) sim::set_battery((float)atof(buf + 5));
    else if (!strncmp(buf, "SEND ", 5)) { for (const char* p = buf + 5; *p; p++) sim::rx.push_back(*p); sim::rx.push_back('\n'); }
    else if (!strcmp(buf, "PWM")) printf("PWM %d %d\n", sim::pin_out[PIN_ENA], sim::pin_out[PIN_ENB]);
    sim::flush();
    printf(".\n"); fflush(stdout);   // end of this step
  }
  return 0;
}
