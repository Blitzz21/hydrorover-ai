#pragma once
#include "rover.hpp"

// Replace this adapter only after the exact board, wiring, driver and sensors
// have been reviewed. No GPIO numbers or driver ratings are guessed here.
class BoardProfile final : public hydro::MotorController {
public:
    static constexpr bool hardware_ready=false;
    static hydro::Config config() {
        hydro::Config config;
        config.stations.clear(); // no station count or itinerary is invented
        return config;
    }
    void begin() { apply({}); }
    void beginCalibration() {}
    hydro::Sensors read(uint32_t) {
        hydro::Sensors s;
        s.calibrated=false;
        s.obstacle_valid=false;
        return s;
    }
    void apply(const hydro::Drive&) override {
        // Intentionally no motor outputs. A real adapter must implement driver
        // enable, direction, PWM and a disabled boot/fault state.
    }
};
