// Talking to the robot's BaltaTraceBridge (robot code) or the practice robot over NetworkTables,
// and red/blue alliance handling.
//
// PathPlanner paths are always stored from the BLUE side; on red, PathPlannerLib flips them.
// For 2026 PathPlannerLib flips by rotation (FlippingUtil.symmetryType = kRotational):
//   x -> fieldLength - x,  y -> fieldWidth - y,  heading -> heading + 180 deg.

export const BRIDGE = { target: '/BaltaTrace/Target', request: '/BaltaTrace/Request', status: '/BaltaTrace/Status' };
// BALTA Crucible publishes this while it simulates the robot: it moves the simulated robot itself on a "reset".
export const SIM_TOPIC = '/BaltaTrace/Sim';
// WPILib publishes the alliance here. Which of the two a robot has also tells its year.
export const ALLIANCE_TOPIC = '/FMSInfo/IsRedAlliance';
export const ALLIANCE_TOPIC_2027 = '/DriverStation/IsRedAlliance';
export const ALLIANCES = [['auto', 'Auto (from robot)'], ['blue', 'Blue'], ['red', 'Red']];

const wrapDeg = (d) => { let a = ((d + 180) % 360 + 360) % 360 - 180; if (a === -180) a = 180; return a; };

export function flipPose(p, field) {
  return { ...p, x: field.w - p.x, y: field.h - p.y, rotDeg: wrapDeg((p.rotDeg || 0) + 180) };
}

// WPILib 2027 robot code measures poses from the center of the field with +X toward the blue wall; Balta Trace (and
// WPILib before 2027) from the blue corner with +X toward red. Half a turn about the center: the same function goes both ways.
export function swapOrigin(p, field) {
  return { ...p, x: field.w / 2 - p.x, y: field.h / 2 - p.y, rotDeg: wrapDeg((p.rotDeg || 0) + 180) };
}

export function flipRecording(rec, field) {
  return { ...rec, samples: rec.samples.map((s) => flipPose(s, field)), events: rec.events };
}

// choice: 'auto' | 'blue' | 'red'; robotIsRed: the robot's IsRedAlliance (undefined if unknown)
export function effectiveAlliance(choice, robotIsRed) {
  if (choice === 'red' || choice === 'blue') return choice;
  return robotIsRed === true ? 'red' : 'blue';
}

export const requestText = (seq, action) => `${seq} ${action}`;
