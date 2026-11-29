#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <deque>
#include <limits>
#include <string>
#include <vector>

namespace hydro {
enum class State { IDLE, CALIBRATING, LINE_FOLLOWING, STATION_REACHED,
    WAITING_FOR_SCAN, PAUSED, OBSTACLE_STOP, LINE_LOST, MISSION_COMPLETE,
    FAULT, EMERGENCY_STOP };
inline const char* name(State s) {
    switch(s) {
    case State::IDLE: return "IDLE"; case State::CALIBRATING: return "CALIBRATING";
    case State::LINE_FOLLOWING: return "LINE_FOLLOWING";
    case State::STATION_REACHED: return "STATION_REACHED";
    case State::WAITING_FOR_SCAN: return "WAITING_FOR_SCAN";
    case State::PAUSED: return "PAUSED"; case State::OBSTACLE_STOP: return "OBSTACLE_STOP";
    case State::LINE_LOST: return "LINE_LOST"; case State::MISSION_COMPLETE: return "MISSION_COMPLETE";
    case State::FAULT: return "FAULT"; case State::EMERGENCY_STOP: return "EMERGENCY_STOP";
    } return "FAULT";
}

// All defaults are floor-simulator parameters. Measure and tune before deployment.
struct Config {
    uint32_t heartbeat_ms=1000, line_loss_ms=80, station_debounce_ms=40;
    uint32_t station_clear_ms=100, settle_ms=250, max_tick_gap_ms=50;
    uint32_t max_command_ttl_ms=2000;
    float obstacle_m=0.20f, base_speed=0.20f, max_speed=0.50f;
    float kp=0.20f, ki=0.01f, kd=0.002f, integral_limit=0.50f;
    std::vector<int> stations{1,2,3};
};
struct Sensors {
    std::array<float,5> black{}; // calibrated: 0=white, 1=black
    bool calibrated=false, obstacle_valid=false, emergency_stop=false;
    float obstacle_m=0;
    int marker=0; // 0=absent; positive IDs come from the board-specific detector
};
struct Drive { float left=0, right=0; bool enabled=false; };

class MotorController {
public:
    virtual ~MotorController()=default;
    virtual void apply(const Drive& drive)=0;
    // Board adapter MUST disable the physical driver during setup and faults.
};
class LineSensor {
    std::array<int,5> low_, high_;
public:
    LineSensor() { reset(); }
    void reset() { low_.fill(std::numeric_limits<int>::max()); high_.fill(std::numeric_limits<int>::min()); }
    void calibrate(const std::array<int,5>& raw) {
        for(size_t i=0;i<5;++i) { low_[i]=std::min(low_[i],raw[i]); high_[i]=std::max(high_[i],raw[i]); }
    }
    bool ready(int min_span=300) const {
        if(min_span<=0) return false;
        for(size_t i=0;i<5;++i)
            if(high_[i]<low_[i] || int64_t(high_[i])-int64_t(low_[i])<min_span) return false;
        return true;
    }
    std::array<float,5> normalize(const std::array<int,5>& raw, bool black_is_high) const {
        std::array<float,5> out{};
        if(!ready(1)) return out;
        for(size_t i=0;i<5;++i) {
            float v=std::clamp((float(raw[i])-float(low_[i]))/(float(high_[i])-float(low_[i])),0.0f,1.0f);
            out[i]=black_is_high?v:1-v;
        } return out;
    }
    static bool position(const Sensors& s, float& error) {
        if(!s.calibrated) return false;
        float mass=0, weighted=0;
        for(size_t i=0;i<5;++i) {
            if(!std::isfinite(s.black[i]) || s.black[i]<0 || s.black[i]>1) return false;
            mass+=s.black[i]; weighted+=s.black[i]*(float(i)-2)/2;
        }
        if(mass<0.25f || mass>4.5f) return false; // all-black is not a unique line
        error=weighted/mass; return true;
    }
};
class LineFollower {
    float integral_=0, previous_=0; bool first_=true;
public:
    void reset() { integral_=previous_=0; first_=true; }
    Drive update(float error, float dt, const Config& c) {
        dt=std::clamp(dt,0.001f,0.05f);
        float derivative=first_?0:(error-previous_)/dt;
        float candidate=std::clamp(integral_+error*dt,-c.integral_limit,c.integral_limit);
        float raw=c.kp*error+c.ki*candidate+c.kd*derivative;
        float correction=std::clamp(raw,-c.max_speed,c.max_speed);
        if(std::abs(raw)<=c.max_speed) integral_=candidate; // anti-windup
        previous_=error; first_=false;
        float base=c.base_speed*(1.0f-0.65f*std::min(1.0f,std::abs(error)));
        // Positive error means strip is to the right: left wheel moves faster.
        return {std::clamp(base+correction,0.0f,c.max_speed),
                std::clamp(base-correction,0.0f,c.max_speed),true};
    }
};
class StationDetector {
    int candidate_=0; uint32_t since_=0, clear_since_=0;
    bool armed_=true, clearing_=false;
public:
    void reset() { candidate_=0; armed_=true; clearing_=false; }
    int update(int marker, uint32_t now, const Config& c) {
        if(marker==0) {
            candidate_=0;
            if(!clearing_) { clear_since_=now; clearing_=true; }
            if(uint32_t(now-clear_since_)>=c.station_clear_ms) armed_=true;
            return 0;
        }
        clearing_=false;
        if(!armed_) return 0;
        if(marker!=candidate_) { candidate_=marker; since_=now; return 0; }
        if(uint32_t(now-since_)>=c.station_debounce_ms) { armed_=false; return marker; }
        return 0;
    }
};
class ObstacleDetector {
public:
    static bool clear(const Sensors& s,const Config& c) {
        return s.obstacle_valid && std::isfinite(s.obstacle_m) && s.obstacle_m>c.obstacle_m;
    }
};
class SafetyController {
public:
    static bool fresh(bool seen,uint32_t last,uint32_t now,const Config& c) {
        return seen && uint32_t(now-last)<c.heartbeat_ms;
    }
};
struct Command {
    std::string command, command_id, boot_id, mission_id, station_id;
    uint32_t seq=0, expires_at_ms=0, visit=0;
    float speed=0.20f;
    bool operator==(const Command& b) const {
        return command==b.command && command_id==b.command_id && boot_id==b.boot_id &&
          mission_id==b.mission_id && station_id==b.station_id && seq==b.seq &&
          expires_at_ms==b.expires_at_ms && visit==b.visit && speed==b.speed;
    }
};
struct Ack { bool ok=false; std::string code; bool duplicate=false; };

class MissionStateMachine {
    Config c_; std::string boot_, mission_, station_;
    State state_=State::IDLE, resume_=State::IDLE;
    LineFollower follower_; StationDetector stations_;
    uint32_t heartbeat_=0,last_tick_=0,lost_since_=0,station_since_=0;
    uint32_t visit_=0,last_seq_=0;
    size_t next_station_=0;
    bool heartbeat_seen_=false,ticked_=false,lost_=false;
    std::deque<std::pair<Command,Ack>> history_;
    Sensors current_; Drive drive_;

    bool active() const {
        return state_==State::LINE_FOLLOWING || state_==State::STATION_REACHED ||
               state_==State::WAITING_FOR_SCAN || state_==State::PAUSED;
    }
    void enter(State s) { state_=s; drive_={}; follower_.reset(); lost_=false; }
    bool safe(uint32_t now) const {
        float error=0;
        return !current_.emergency_stop && ObstacleDetector::clear(current_,c_) &&
               LineSensor::position(current_,error) &&
               SafetyController::fresh(heartbeat_seen_,heartbeat_,now,c_);
    }
    Ack execute(const Command& cmd,uint32_t now) {
        const auto& op=cmd.command;
        if(op=="GET_STATUS") return {true,"OK"};
        if(op=="HEARTBEAT") { heartbeat_=now; heartbeat_seen_=true; return {true,"OK"}; }
        if(state_==State::EMERGENCY_STOP) return {false,"ESTOP_LATCHED"};
        if(op=="STOP_MISSION") { enter(State::IDLE); mission_.clear(); station_.clear(); return {true,"OK"}; }
        if(op=="CALIBRATE_LINE" && state_==State::IDLE) { enter(State::CALIBRATING); return {true,"OK"}; }
        if(op=="SET_SPEED" && state_==State::IDLE) {
            if(!std::isfinite(cmd.speed) || cmd.speed<0 || cmd.speed>c_.max_speed) return {false,"BAD_SPEED"};
            c_.base_speed=cmd.speed; return {true,"OK"};
        }
        if(op=="START_MISSION") {
            if(state_!=State::IDLE && state_!=State::MISSION_COMPLETE) return {false,"BAD_STATE"};
            if(cmd.mission_id.empty() || c_.stations.empty() || !safe(now)) return {false,"NOT_READY"};
            mission_=cmd.mission_id; station_.clear(); visit_=0; next_station_=0; stations_.reset();
            enter(State::LINE_FOLLOWING); return {true,"OK"};
        }
        if(cmd.mission_id!=mission_ || mission_.empty()) return {false,"WRONG_MISSION"};
        if(op=="PAUSE_MISSION" && (state_==State::LINE_FOLLOWING || state_==State::WAITING_FOR_SCAN || state_==State::STATION_REACHED)) {
            resume_=state_; enter(State::PAUSED); return {true,"OK"};
        }
        if(op=="RESUME_MISSION" && state_==State::PAUSED && safe(now)) {
            // Resuming a scan pause returns to waiting; it never authorizes departure.
            if(resume_==State::STATION_REACHED) { station_since_=now; enter(State::STATION_REACHED); }
            else enter(resume_);
            return {true,"OK"};
        }
        if(op=="CONTINUE" && state_==State::WAITING_FOR_SCAN) {
            if(cmd.station_id!=station_ || cmd.visit!=visit_) return {false,"WRONG_STATION"};
            if(!safe(now)) return {false,"NOT_READY"};
            ++next_station_;
            enter(next_station_>=c_.stations.size()?State::MISSION_COMPLETE:State::LINE_FOLLOWING);
            return {true,"OK"};
        }
        return {false,"BAD_STATE_OR_COMMAND"};
    }
public:
    explicit MissionStateMachine(std::string boot,Config config={}):c_(config),boot_(boot) {}
    State state() const { return state_; }
    const Drive& drive() const { return drive_; }
    const Sensors& sensors() const { return current_; }
    const std::string& boot_id() const { return boot_; }
    const std::string& mission_id() const { return mission_; }
    const std::string& station_id() const { return station_; }
    uint32_t visit() const { return visit_; }
    uint32_t last_seq() const { return last_seq_; }

    void tick(const Sensors& s,uint32_t now) {
        current_=s;
        if(s.emergency_stop) { enter(State::EMERGENCY_STOP); last_tick_=now; ticked_=true; return; }
        if(state_==State::EMERGENCY_STOP) return;
        uint32_t elapsed=ticked_?uint32_t(now-last_tick_):10;
        last_tick_=now; ticked_=true;
        if(active() && elapsed>c_.max_tick_gap_ms) { enter(State::FAULT); return; }
        if(active() && !SafetyController::fresh(heartbeat_seen_,heartbeat_,now,c_)) { enter(State::FAULT); return; }
        if(active() && !ObstacleDetector::clear(s,c_)) { enter(State::OBSTACLE_STOP); return; }
        if(state_==State::CALIBRATING) { if(s.calibrated) enter(State::IDLE); return; }
        if(state_==State::STATION_REACHED) {
            if(uint32_t(now-station_since_)>=c_.settle_ms) enter(State::WAITING_FOR_SCAN);
            return;
        }
        if(state_!=State::LINE_FOLLOWING) { drive_={}; return; }
        int marker=stations_.update(s.marker,now,c_);
        if(marker) {
            if(next_station_>=c_.stations.size() || marker!=c_.stations[next_station_]) { enter(State::FAULT); return; }
            station_="S"+std::to_string(marker); ++visit_; station_since_=now;
            enter(State::STATION_REACHED); return;
        }
        float error=0;
        if(!LineSensor::position(s,error)) {
            drive_={}; // disable immediately, then latch after configured persistence
            if(!lost_) { lost_since_=now; lost_=true; }
            if(uint32_t(now-lost_since_)>=c_.line_loss_ms) enter(State::LINE_LOST);
            return;
        }
        lost_=false; drive_=follower_.update(error,float(elapsed)/1000,c_);
    }

    Ack command(const Command& cmd,uint32_t now) {
        // Re-evaluate safety with the most recently sampled sensors before dispatch.
        if(current_.emergency_stop) enter(State::EMERGENCY_STOP);
        if(cmd.boot_id!=boot_) return {false,"WRONG_BOOT"};
        for(const auto& item:history_) if(item.first.command_id==cmd.command_id) {
            if(!(item.first==cmd)) return {false,"COMMAND_ID_COLLISION"};
            auto ack=item.second; ack.duplicate=true; return ack;
        }
        int32_t remaining=static_cast<int32_t>(cmd.expires_at_ms-now);
        if(remaining<=0 || uint32_t(remaining)>c_.max_command_ttl_ms) return {false,"EXPIRED_OR_BAD_DEADLINE"};
        if(cmd.seq==0 || cmd.seq<=last_seq_) return {false,"STALE_SEQUENCE"};
        if(cmd.command_id.empty() || cmd.command_id.size()>64 || !std::isfinite(cmd.speed)) return {false,"MALFORMED"};
        last_seq_=cmd.seq;
        Ack ack=execute(cmd,now);
        history_.push_back({cmd,ack}); if(history_.size()>32) history_.pop_front();
        return ack;
    }
};

// Framing is separate from JSON parsing so oversized frames cannot become commands.
class SerialProtocol {
    std::string buffer_; bool discard_=false;
public:
    bool feed(char ch,std::string& line) {
        if(ch=='\n') {
            bool ready=!discard_ && !buffer_.empty();
            if(ready) line=buffer_;
            buffer_.clear(); discard_=false; return ready;
        }
        if(discard_) return false;
        if(buffer_.size()>=1024) { buffer_.clear(); discard_=true; return false; }
        buffer_+=ch; return false;
    }
};
} // namespace hydro
