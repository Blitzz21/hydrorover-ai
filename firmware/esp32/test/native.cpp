#include "rover.hpp"
#include <cassert>
#include <iostream>
using namespace hydro;
Sensors clear() { Sensors s; s.calibrated=true; s.black={0,0,1,0,0}; s.obstacle_valid=true; s.obstacle_m=1; return s; }
Command cmd(std::string op,uint32_t seq,uint32_t now=0) {
    Command c; c.command=op; c.command_id="C"+std::to_string(seq); c.boot_id="boot";
    c.seq=seq; c.expires_at_ms=now+500; c.mission_id="M1"; return c;
}
void start(MissionStateMachine& r) {
    r.tick(clear(),0); assert(r.command(cmd("HEARTBEAT",1),0).ok);
    assert(r.command(cmd("START_MISSION",2),0).ok);
    r.tick(clear(),10); assert(r.drive().enabled);
}
int main() {
    int checks=0;
    { MissionStateMachine r("boot"); assert(!r.drive().enabled); assert(!r.command(cmd("START_MISSION",1),0).ok); ++checks; }
    { MissionStateMachine r("boot"); start(r); auto s=clear(); s.emergency_stop=true; r.tick(s,20);
      assert(r.state()==State::EMERGENCY_STOP && !r.drive().enabled); s.emergency_stop=false; r.tick(s,30);
      assert(!r.command(cmd("STOP_MISSION",3,30),30).ok); ++checks; }
    { MissionStateMachine r("boot"); start(r); auto s=clear(); s.obstacle_m=0.1; r.tick(s,20);
      assert(r.state()==State::OBSTACLE_STOP && !r.drive().enabled); r.tick(clear(),30);
      assert(!r.command(cmd("RESUME_MISSION",3,30),30).ok); ++checks; }
    { MissionStateMachine r("boot"); start(r); auto s=clear(); s.black.fill(0);
      for(uint32_t t=20;t<=110;t+=10) r.tick(s,t);
      assert(r.state()==State::LINE_LOST && !r.drive().enabled); ++checks; }
    { MissionStateMachine r("boot"); start(r); for(uint32_t t=20;t<=1010;t+=10) r.tick(clear(),t);
      assert(r.state()==State::FAULT && !r.drive().enabled); ++checks; }
    { MissionStateMachine r("boot"); start(r); r.tick(clear(),100);
      assert(r.state()==State::FAULT); ++checks; }
    { MissionStateMachine r("boot"); r.tick(clear(),0); auto c=cmd("HEARTBEAT",1); c.expires_at_ms=0;
      assert(!r.command(c,0).ok); c=cmd("HEARTBEAT",1);c.boot_id="old";assert(!r.command(c,0).ok); ++checks; }
    { MissionStateMachine r("boot"); start(r); auto stop=cmd("STOP_MISSION",3,20); assert(r.command(stop,20).ok);
      auto ack=r.command(stop,30);assert(ack.ok && ack.duplicate); stop.command="START_MISSION";
      assert(!r.command(stop,30).ok && r.state()==State::IDLE); ++checks; }
    { MissionStateMachine r("boot"); start(r); auto s=clear(); s.marker=1;
      for(uint32_t t=20;t<=330;t+=10) r.tick(s,t);
      assert(r.state()==State::WAITING_FOR_SCAN && r.visit()==1 && !r.drive().enabled);
      auto pause=cmd("PAUSE_MISSION",3,330); assert(r.command(pause,330).ok);
      auto go=cmd("CONTINUE",4,330);go.station_id="S1";go.visit=1;
      assert(!r.command(go,330).ok); assert(r.command(cmd("RESUME_MISSION",5,330),330).ok);
      assert(r.state()==State::WAITING_FOR_SCAN);go=cmd("CONTINUE",6,330);go.station_id="S2";go.visit=1;
      assert(!r.command(go,330).ok); go=cmd("CONTINUE",7,330);go.station_id="S1";go.visit=1;
      assert(r.command(go,330).ok);auto duplicate=r.command(go,340);assert(duplicate.ok && duplicate.duplicate);
      for(uint32_t t=340;t<=400;t+=10) r.tick(s,t);
      assert(r.state()==State::LINE_FOLLOWING && r.visit()==1); ++checks; }
    { LineFollower f;Config c;auto d=f.update(1,0.01,c);assert(d.left>d.right && d.left<=c.max_speed);
      for(int i=0;i<10000;++i) d=f.update(1,0.01,c);
      assert(std::isfinite(d.left) && d.right>=0 && d.left<=c.max_speed); ++checks; }
    { SerialProtocol p;std::string line; for(int i=0;i<2000;++i) assert(!p.feed('x',line));
      assert(!p.feed('\n',line));assert(!p.feed('{',line));assert(!p.feed('}',line));assert(p.feed('\n',line));assert(line=="{}"); ++checks; }
    { LineSensor l;std::array<int,5> low{100,100,100,100,100}, high{1000,1000,1000,1000,1000};
      l.calibrate(low);assert(!l.ready());l.calibrate(high);assert(l.ready()); ++checks; }
    { MissionStateMachine r("boot"); start(r);auto s=clear();s.marker=2;
      for(uint32_t t=20;t<=80;t+=10) r.tick(s,t);assert(r.state()==State::FAULT); ++checks; }
    { MissionStateMachine r("boot");start(r);auto c=cmd("HEARTBEAT",1,20);
      assert(!r.command(c,20).ok); ++checks; }
    { Config c;c.stations={1};MissionStateMachine r("boot",c);start(r);auto s=clear();s.marker=1;
      for(uint32_t t=20;t<=330;t+=10) r.tick(s,t);
      auto go=cmd("CONTINUE",3,330);go.station_id="S1";go.visit=1;
      assert(r.command(go,330).ok && r.state()==State::MISSION_COMPLETE && !r.drive().enabled); ++checks; }
    { MissionStateMachine r("boot");start(r);auto s=clear();s.black.fill(1);r.tick(s,20);
      assert(!r.drive().enabled);s=clear();r.tick(s,30);assert(r.drive().enabled); ++checks; }
    { StationDetector d;Config c;assert(d.update(1,0,c)==0);assert(d.update(1,40,c)==1);
      assert(d.update(1,80,c)==0);d.update(0,100,c);assert(d.update(1,150,c)==0);
      d.update(0,200,c);d.update(0,310,c);d.update(2,320,c);assert(d.update(2,370,c)==2); ++checks; }
    { MissionStateMachine r("boot");auto s=clear();uint32_t t=0xFFFFFFF0;
      r.tick(s,t);auto hb=cmd("HEARTBEAT",1,t);assert(r.command(hb,t).ok);
      auto begin=cmd("START_MISSION",2,t);assert(r.command(begin,t).ok);
      r.tick(s,4);assert(r.drive().enabled); ++checks; }
    std::cout << checks << " native controller scenarios passed\n";
}
