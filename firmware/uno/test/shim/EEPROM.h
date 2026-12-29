#pragma once
// Stand-in for the Arduino EEPROM library: 1 KB kept in memory, starting erased (0xFF) like a new Uno.
#include <cstring>
#include <cstdint>
struct EEPROMClass {
  uint8_t data[1024];
  EEPROMClass() { memset(data, 0xFF, sizeof data); }
  template <class T> T& get(int a, T& v) { memcpy(&v, data + a, sizeof v); return v; }
  template <class T> const T& put(int a, const T& v) { memcpy(data + a, &v, sizeof v); return v; }
};
extern EEPROMClass EEPROM;
