// Constants of the character: clip files and their timing windows, posture, limb and floor clamp settings, speeds.
import { STEP_UP_MAX } from "./collision.js";
import * as THREE from "three";

// How far above its feet the ground is looked for: a step up, so the floor
// of a building or the next stair is found, but not its roof.
export const GROUND_REACH_ABOVE_FEET = STEP_UP_MAX + 0.1;
// How far above the hips target the floor may be when sitting or lying, so
// a pose that sinks slightly still finds the floor it rests on.
export const POSTURE_FLOOR_MARGIN = 0.3;

// Absolute paths - this module is imported by pages served from routes
// outside /game_test/ (e.g. /game-test-scene), so relative paths would
// resolve against the wrong base URL. The files themselves are still
// served by the /game_test StaticFiles mount and the separate /avatar
// mount, both in main.py.
export const CLIP_FOLDER = '/game_test/Game_FBX_Animations/';
// The one file the game reads its clips from: every clip of CLIP_FOLDER and POSTURE_CLIP_FOLDER packed by
// tools/pack_clips.html, served by the /game_assets mount.
export const CLIP_PACK_URL = '/game_assets/animations/clips.json';
export const CLIPS = {
  idle: 'Idle.fbx', walk: 'Walking.fbx', run: 'Running.fbx',
  stairsUp: 'Aescending_Stairs.fbx', stairsDown: 'Descending_Stairs.fbx',
  jump: 'Jump.fbx', runJump: 'Running_Jump.fbx',
  kneelDown: 'Kneeling Down.fbx', kneelIdle: 'Kneeling.fbx',
};
export const DRACO_DECODER_PATH = '/vendor/three/jsm/libs/draco/';
// Span of each stairs clip (seconds into the clip) that plays during a
// step transition - one step's worth of motion out of the flight of
// stairs the clip depicts. Played from its start to its end over the
// transition's duration.
export const STEP_CLIP_WINDOWS = { stairsUp: [0.3, 1.0], stairsDown: [0.0, 0.5] };
// The jump clips are in place: the jump itself is the Hips rising and
// falling inside the clip. Span of each clip (seconds into the clip) that
// is played, its playback speed, and the blend time into it. The standing
// jump is used when no movement key is held, the running jump otherwise.
export const JUMP_WINDOWS = { jump: [0, 2.2], runJump: [0, 0.8] };
export const JUMP_RATES = { jump: 1.25, runJump: 1 };
export const JUMP_FADE = 0.15;
export const JUMP_COOLDOWN_SECONDS = 0.3; // after a jump ends, before the next one can start

// Clips for sitting down, standing up and lying down, loaded straight
// from Mixamo downloads kept in their own folder (prepareMixamoClip
// converts their root bone to this rig's convention). The sitting and
// lying poses themselves come in a male and a female version; they are only
// used when USE_GENDERED_HOLD_POSES is on, otherwise the character holds
// the last pose of the sit-down / lie-down clip it just played.
export const POSTURE_CLIP_FOLDER = CLIP_FOLDER + 'Raw_files/';
export const USE_GENDERED_HOLD_POSES = true;
export const POSTURE_CLIPS = {
  sitDown: 'Sitdown_from_standing.fbx',
  standFromSit: 'Stand_Up_from_sitting.fbx',
  standFromLay: 'Stand_Up_from_laying.fbx',
  // Looping seated pose while driving a vehicle, and the clips of getting
  // into and out of one.
  drive: 'Driving_Car.fbx',
  enterCar: 'Entering_Car.fbx',
  exitCar: 'Exiting_Car.fbx',
  // The wall climb out of a pool, played from the swimmer's spot up onto the bank.
  climbOut: 'Sprint_To_Wall_Climb.fbx',
  // The climbing clip of a pool ladder, played in place (reversed going down).
  ladder: 'Climbing Ladder.fbx',
};
// Times (seconds into the clip) at which the car's driver door opens or
// closes while getting in or out; `closeWhenClear` leaves the door open until
// nobody stands in its swing.
export const CAR_DOOR_EVENTS = {
  enterCar: [{ time: 0, door: 'open' }, { time: 4.0, door: 'close' }],
  exitCar: [{ time: 0.5, door: 'open' }, { time: 4.0, door: 'closeWhenClear' }],
};
export const GENDERED_POSTURE_CLIPS = {
  male: { sitIdle: 'Male_Sitting.fbx', layIdle: 'Male_Laying.fbx' },
  female: { sitIdle: 'Female_Sitting.fbx', layIdle: 'Female_Laying.fbx' },
};
// Span of each posture clip (seconds into the clip) that contains the
// actual movement, leaving out the still lead-in and tail. Lying down
// plays the stand-up-from-laying span in reverse.
export const POSTURE_WINDOWS = {
  sitDown: [1.5, 3.2], standFromSit: [0.5, 2.0], standFromLay: [1.0, 6.4], kneelDown: [0.2, 2.6],
  enterCar: [1.9, 4.6], exitCar: [0.5, 3.4],
  // From where the character grabs the wall to the end of the clip; the sprint and the jump before it are left out.
  // It ends just before the clip's last frame, a time the clip's playback does not quite reach.
  climbOut: [0.633, 1.78],
};
// Playback speed of each posture clip's span.
export const POSTURE_RATES = { sitDown: 1, standFromSit: 1, standFromLay: 1.4, kneelDown: 1.2, enterCar: 1, exitCar: 1, climbOut: 1 };
export const POSTURE_FADE = 0.4; // seconds to blend into a held sitting/lying pose
export const STILL_POSE_MAX_DURATION = 0.1; // seconds; hold clips shorter than this are a single pose
export const STILL_POSE_LENGTH = 2; // seconds a single-pose hold clip is stretched to
// Size of the tiny back-and-forth drift added to a stretched single-pose
// clip (radians for rotations, meters for positions; far below anything
// visible). It keeps every animated value changing from frame to frame:
// the animation mixer only writes a bone when its value changed, so a
// perfectly constant pose would stop being applied and the avatar's own
// body-pose animation would show through.
export const STILL_POSE_DRIFT = 2e-4;
export const HELD_POSE_SETTLE_SECONDS = 0.6; // time after a held pose starts before it is fitted to the ground
export const HELD_POSE_GROUND_GAP = 0.005; // meters between the lowest point of a fitted held pose and the ground
// Share of the avatar's vertices other than the limbs', counted from the
// lowest, that may end up below the ground when a held pose is fitted to
// it: the pose is rested on the body (torso, thighs, head, hair) at its
// lowest point, apart from a few stray vertices.
export const HELD_POSE_GROUND_PERCENTILE = 0.002;
// Arms (upper arm to fingers) and lower legs (knee to toes), the parts
// of a held pose that are turned about their top joint to rest on the
// ground instead of moving the whole body.
export const LIMB_BONE_NAME = /^(Left|Right)(Arm|ForeArm|Hand|Leg|Foot|Toe)/;
export const LIMB_CONTACT_RANGE = 0.05;  // meters; a limb floating this close above the ground is lowered onto it
export const MIN_LIMB_REACH = 0.15;      // meters; a point closer to the joint than this isn't fixed by turning the limb
export const MAX_LIMB_TURN_ANGLE = 0.35; // radians; most a limb is turned to meet the ground
// Foot joints that keep a jump's feet from sinking: each must stay at
// least as high above the ground as it is when standing.
export const JUMP_FOOT_BONES = ['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'];
// Height of the hips above the seat surface when seated, meters.
export const SIT_HIPS_ABOVE_SEAT = 0.14;
// Driving: the seated character is slid along the car (forward positive) by
// the least amount, within this range in meters, that brings the pedals and
// the steering wheel within reach, trying each step in turn. A foot or hand
// target must lie within this share of the full length of the leg or arm.
export const DRIVER_SEAT_SHIFT_MIN = -0.05;
export const DRIVER_SEAT_SHIFT_MAX = 0.2;
export const DRIVER_SEAT_SHIFT_STEP = 0.01;
export const DRIVER_LEG_STRETCH_MAX = 0.97;
export const DRIVER_ARM_STRETCH_MAX = 0.95;
// The direction each knee and elbow bends toward, as weights on the car's
// forward, up and outward (away from the middle of the body) directions.
export const DRIVER_KNEE_BEND = { forward: 0.6, up: 1, outward: 0.25 };
export const DRIVER_ELBOW_BEND = { forward: -0.2, up: -1, outward: 0.7 };
// Garments (by material name) whose vertices are held up on the seat while
// sitting and on the ground while lying, instead of sinking through them.
export const FLOOR_CLAMP_MATERIAL_NAME = /Tops|Bottoms|Skirt|Dress/i;
export const NO_FLOOR_CLAMP = -1e5; // clamp height while nothing is clamped
export const FLOOR_CLAMP_GAP = 0.004; // meters above the surface a clamped vertex is held
// While sitting, lying or moving between those and standing, these
// joints are kept at least this far (meters) above the ground so the body
// doesn't sink into the floor.
export const BODY_FLOOR_CLEARANCE = {
  Hips: 0.12, Spine: 0.12, Spine1: 0.12, Spine2: 0.12, Neck: 0.1, Head: 0.12,
  LeftShoulder: 0.08, RightShoulder: 0.08, LeftArm: 0.06, RightArm: 0.06,
  LeftForeArm: 0.05, RightForeArm: 0.05, LeftHand: 0.04, RightHand: 0.04,
  LeftUpLeg: 0.1, RightUpLeg: 0.1, LeftLeg: 0.06, RightLeg: 0.06,
  LeftFoot: 0.05, RightFoot: 0.05, LeftToeBase: 0.02, RightToeBase: 0.02,
};
// Mixamo downloads are Y-up with positions in centimeters; this rig's
// clips are Z-up in meters with the root bone turned 90 degrees about X.
export const RAW_ROOT_ROTATION = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
export const RIG_ARMATURE_ROTATION = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
export const CM_TO_M = 0.01;

export const WALK_SPEED = 1.6;   // meters/second
export const BACK_STEP_SPEED = 0.9;     // meters/second, walking backward
export const RUN_SPEED = 4.2;
export const CHARACTER_RADIUS = 0.25; // approximate width for collision purposes, meters
export const TURN_SMOOTHING = 12; // higher = character snaps to facing direction faster

// Swimming (character_water.js). The clips are Mixamo downloads kept in POSTURE_CLIP_FOLDER: the one played while
// treading water and the one played while swimming.
export const WATER_CLIPS = { swimIdle: 'Treading Water.fbx', swim: 'Swimming.fbx' };
// Clips authored facing the opposite way from the rest; they are turned around when loaded.
export const TURNED_AROUND_CLIPS = new Set(['ladder']);
export const SWIM_SPEED = 1.1;             // meters/second
export const SWIM_FAST_SPEED = 2.2;        // meters/second with the run key held
export const SWIM_FAST_CLIP_RATE = 2;      // playback speed of the swimming clip while swimming fast
export const SWIM_BANK_REACH = 0.6;        // meters above the water surface up to which ground counts as bank
export const SWIM_BANK_BELOW_SURFACE = 0.15; // ground higher than this far below the surface is bank
export const SWIM_BANK_MARGIN = 0.15;      // meters kept between a joint's thickness and the bank
export const SWIM_FIELD_CELL = 0.15;       // meters: grid cell of a pool's clearance map
export const SWIM_PUSH_SPEED = 1.5;        // meters/second at which a swimmer is pushed out of a bank
export const SWIM_ENTRY_DRIFT_SPEED = 2;   // meters/second a character falling into the water carries on at ...
export const SWIM_ENTRY_DRIFT_SECONDS = 0.6; // ... slowing to a stop over this long
export const SWIM_NECK_ABOVE_WATER = 0.05; // meters the neck bone is held above the water surface
export const SWIM_FLOAT_RATE = 4;          // per second: how fast the character sinks or rises to its floating height
export const WATER_ENTRY_DEPTH = 0.6;      // feet lower than this below the surface are not over the water
export const CLIMB_OUT_REACH = 2;          // meters ahead of the swimmer within which a bank can be climbed onto
export const CLIMB_OUT_STEP = 0.1;         // meters between the points looked at along that distance
export const CLIMB_OUT_LAND_DISTANCE = 0.55; // meters beyond the bank's edge where the climb ends

// Pool ladder (character_ladder.js)
export const LADDER_REACH = 1.6;               // meters from the ladder's foot (in the water) or top (on the deck) within which it can be used
export const LADDER_STANCE = 0.35;             // meters in front of the rails that the hips are while climbing
export const LADDER_CLIMB_SPEED = 0.8;         // meters/second up or down the rails
export const LADDER_MOUNT_SECONDS = 0.6;       // time to get from where the character is onto the rails
export const LADDER_DISMOUNT_SECONDS = 0.9;    // time to step from the top of the rails onto the deck
export const LADDER_EXIT_DISTANCE = 0.5;       // meters beyond the first bank point past the top of the rails where the climb up ends
export const LADDER_DECK_SEARCH = 3;           // meters looked along from the top of the rails, away from the water, for the bank
export const LADDER_DECK_STEP = 0.05;          // meters between the points looked at
export const LADDER_HIPS_BELOW_TOP = 0.65;     // meters the hips are below the top of the rails at the end of the climb up
export const LADDER_HIPS_BELOW_SURFACE = 0.5;  // meters the hips are below the water surface at the foot of the climb
export const LADDER_FADE = 0.3;                // seconds to blend into the climbing clip
