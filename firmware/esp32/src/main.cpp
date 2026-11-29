#include <Arduino.h>
#include <ArduinoJson.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <memory>
#include "rover.hpp"
#include "board_profile.hpp"

BoardProfile board;
std::unique_ptr<hydro::MissionStateMachine> rover;
hydro::SerialProtocol framing;
uint32_t last_control=0,last_status=0;

void fields(JsonDocument& doc) {
    doc["version"]=1; doc["boot_id"]=rover->boot_id(); doc["uptime_ms"]=millis();
    doc["last_seq"]=rover->last_seq(); doc["state"]=hydro::name(rover->state());
    doc["mission_id"]=rover->mission_id();doc["station_id"]=rover->station_id();
    doc["visit"]=rover->visit();doc["motors_enabled"]=rover->drive().enabled;
    doc["hardware_ready"]=BoardProfile::hardware_ready;
    const auto& sensors=rover->sensors();
    doc["line_calibrated"]=sensors.calibrated;doc["obstacle_valid"]=sensors.obstacle_valid;
    doc["emergency_stop_input"]=sensors.emergency_stop;doc["marker_id"]=sensors.marker;
    if(sensors.obstacle_valid && std::isfinite(sensors.obstacle_m)) doc["obstacle_m"]=sensors.obstacle_m;
    else doc["obstacle_m"]=nullptr;
    float error=0;
    if(hydro::LineSensor::position(sensors,error)) doc["line_error"]=error;else doc["line_error"]=nullptr;
    doc["motor_left"]=rover->drive().left;doc["motor_right"]=rover->drive().right;
}
void send(JsonDocument& doc) {
    String data; serializeJson(doc,data);data+='\n';
    // Do not stall sensor updates waiting for a disconnected serial consumer.
    if(Serial.availableForWrite()>=int(data.length())) Serial.write(data.c_str(),data.length());
}
void status() {
    JsonDocument doc;fields(doc);doc["type"]="event";
    doc["event"]=rover->state()==hydro::State::WAITING_FOR_SCAN?"STATION_REACHED":"STATUS_UPDATE";
    send(doc);
}
bool identifier(const char* s,bool empty=false) {
    if(!s) return false;
    size_t count=0;for(;*s;++s,++count) {
        if(!((*s>='a'&&*s<='z')||(*s>='A'&&*s<='Z')||(*s>='0'&&*s<='9')||*s=='_'||*s=='-')) return false;
        if(count>=64) return false;
    } return empty || count>0;
}
bool decode(JsonDocument& d,hydro::Command& c) {
    if(!d.is<JsonObject>() || !d["version"].is<int>() || d["version"].as<int>()!=1 ||
       !d["type"].is<const char*>() || strcmp(d["type"],"command")) return false;
    for(JsonPair p:d.as<JsonObject>()) {
        const char* key=p.key().c_str();
        if(strcmp(key,"version") && strcmp(key,"type") && strcmp(key,"command") &&
           strcmp(key,"command_id") && strcmp(key,"boot_id") && strcmp(key,"seq") &&
           strcmp(key,"expires_at_ms") && strcmp(key,"mission_id") && strcmp(key,"station_id") &&
           strcmp(key,"visit") && strcmp(key,"speed")) return false;
    }
    for(const char* key:{"command","command_id","boot_id","mission_id","station_id"})
        if(!d[key].is<const char*>() || !identifier(d[key],strcmp(key,"mission_id")==0 || strcmp(key,"station_id")==0)) return false;
    for(const char* key:{"seq","expires_at_ms","visit"}) if(!d[key].is<uint32_t>()) return false;
    if(!d["speed"].is<float>() || d["speed"].as<float>()<0 || d["speed"].as<float>()>0.5f ||
       d["visit"].as<uint32_t>()>1000000) return false;
    c.command=d["command"].as<std::string>();c.command_id=d["command_id"].as<std::string>();
    c.boot_id=d["boot_id"].as<std::string>();c.mission_id=d["mission_id"].as<std::string>();
    c.station_id=d["station_id"].as<std::string>();c.seq=d["seq"];
    c.expires_at_ms=d["expires_at_ms"];c.visit=d["visit"];c.speed=d["speed"];
    return std::isfinite(c.speed);
}
void receive(const std::string& line) {
    JsonDocument doc;
    if(deserializeJson(doc,line,DeserializationOption::NestingLimit(4))) return;
    if(doc.is<JsonObject>() && doc.size()==2 && doc["version"].is<int>() && doc["version"].as<int>()==1 &&
       doc["type"].is<const char*>() && !strcmp(doc["type"],"status_request")) { status(); return; }
    hydro::Command c;
    if(!decode(doc,c)) return; // malformed input can never authorize movement
    auto ack=rover->command(c,millis());
    if(ack.ok && !ack.duplicate && c.command=="CALIBRATE_LINE") board.beginCalibration();
    board.apply(rover->drive());
    JsonDocument response;fields(response);response["type"]="ack";
    response["command_id"]=c.command_id;response["seq"]=c.seq;
    response["ok"]=ack.ok;response["code"]=ack.code;response["duplicate"]=ack.duplicate;
    send(response);
}
void setup() {
    board.begin(); // disable physical drive before communication or allocation
    Serial.setTxBufferSize(2048);Serial.begin(115200);
    esp_task_wdt_init(1,true);esp_task_wdt_add(nullptr);
    char nonce[33];snprintf(nonce,sizeof(nonce),"%08lx%08lx%08lx%08lx",
        (unsigned long)esp_random(),(unsigned long)esp_random(),(unsigned long)esp_random(),(unsigned long)esp_random());
    rover=std::make_unique<hydro::MissionStateMachine>(nonce,BoardProfile::config());
    status();
}
void loop() {
    esp_task_wdt_reset();
    uint32_t now=millis();
    if(uint32_t(now-last_control)>=10) {
        last_control=now;rover->tick(board.read(now),now);board.apply(rover->drive());
    }
    // Limit parsing work per loop to preserve the control cadence under input flood.
    std::string line;
    for(int count=0;count<256 && Serial.available();++count)
        if(framing.feed(char(Serial.read()),line)) receive(line);
    if(uint32_t(now-last_status)>=250) { last_status=now;status(); }
}
