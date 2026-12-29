#pragma once
// Minimal stand-in for the Arduino core so the Uno sketch can run on a PC for tests (see ../sim.cpp).
// Only what hydrorover_uno.ino uses. Time, pins and the serial port are simulated.
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <string>
#include <type_traits>

typedef uint8_t byte;
#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define A0 14
#define A1 15
#define A2 16
#define A3 17
#define A4 18
#define A5 19

namespace sim {
extern uint32_t now_us;
extern int pin_out[20];      // last digitalWrite / analogWrite value per pin
extern int pin_in[20];       // value digitalRead returns
extern int analog_in[20];    // value analogRead returns
extern std::deque<char> rx;  // bytes from the "Pi" to the Uno
extern std::string tx;       // bytes from the Uno to the "Pi"
void on_digital_write(uint8_t pin, int value);
}

inline unsigned long millis() { return sim::now_us / 1000; }
inline unsigned long micros() { return sim::now_us; }
inline void delayMicroseconds(unsigned int us) { sim::now_us += us; }
inline void pinMode(uint8_t, uint8_t) {}
inline void digitalWrite(uint8_t pin, int v) { sim::pin_out[pin] = v; sim::on_digital_write(pin, v); }
inline int digitalRead(uint8_t pin) { return sim::pin_in[pin]; }
inline void analogWrite(uint8_t pin, int v) { sim::pin_out[pin] = v; }
inline int analogRead(uint8_t pin) { return sim::analog_in[pin]; }
inline void noInterrupts() {}
inline void interrupts() {}
inline void randomSeed(unsigned long s) { srand((unsigned)s); }
inline long random(long howbig) { return rand() % howbig; }

template <class A, class B> inline typename std::common_type<A, B>::type min(A a, B b) { return a < b ? a : b; }
template <class A, class B> inline typename std::common_type<A, B>::type max(A a, B b) { return a > b ? a : b; }
template <class T, class L, class H> inline T constrain(T x, L lo, H hi) { return x < lo ? lo : (x > hi ? hi : x); }
using std::isfinite;
using std::fabs;

// Flash strings are plain strings on a PC.
class __FlashStringHelper;
#define F(s) (reinterpret_cast<const __FlashStringHelper*>(s))
#define PSTR(s) (s)
typedef const char* PGM_P;
#define strcmp_P strcmp
#define snprintf_P snprintf

class Print {
 public:
  virtual ~Print() {}
  virtual size_t write(uint8_t c) = 0;
  size_t write(const uint8_t* b, size_t n) { size_t k = 0; while (n--) k += write(*b++); return k; }
  size_t print(const char* s) { size_t k = 0; while (*s) k += write((uint8_t)*s++); return k; }
  size_t print(const __FlashStringHelper* s) { return print(reinterpret_cast<const char*>(s)); }
  size_t print(char c) { return write((uint8_t)c); }
  size_t print(int v) { return num((long long)v); }
  size_t print(unsigned v) { return num((long long)v); }
  size_t print(long v) { return num((long long)v); }
  size_t print(unsigned long v) { return num((long long)v); }
  size_t print(unsigned char v) { return num((long long)v); }
  size_t print(double v, int digits = 2) { char b[40]; snprintf(b, sizeof b, "%.*f", digits, v); return print(b); }
 private:
  size_t num(long long v) { char b[24]; snprintf(b, sizeof b, "%lld", v); return print(b); }
};

class HardwareSerial : public Print {
 public:
  void begin(unsigned long) {}
  int available() { return (int)sim::rx.size(); }
  int read() { if (sim::rx.empty()) return -1; char c = sim::rx.front(); sim::rx.pop_front(); return (uint8_t)c; }
  int availableForWrite() { return 63; }             // like the Uno's 64-byte transmit buffer
  using Print::write;
  size_t write(uint8_t c) override { sim::tx += (char)c; return 1; }
};
extern HardwareSerial Serial;

// Interrupt registers: only stored, the simulation calls the handlers itself.
extern uint8_t PCICR, PCMSK0, PCMSK1;
#define _BV(b) (1 << (b))
#define PCIE0 0
#define PCIE1 1
#define PCINT2 2
#define PCINT5 5
#define PCINT9 1
#define ISR(name) void name()
