// Where the game reads its models and data from.
//
// The game as players run it (scene.html?mode=app) reads what the app downloaded into its data folder, which the
// server serves at /game_assets. Developer mode (scene.html without mode=app) reads the working files of this
// folder, so changes made in Blender show up without packing anything.

export const APP_MODE = new URLSearchParams(location.search).get("mode") === "app";

const GAME_ASSETS_URL = "/game_assets/";
const DEV_HOUSE_URL = "/game_test/rooms_scenes_models/Current_Modified_Home_house/Home_House.glb";

// The folder of the item files (dishes, clothes, appliances, ...) and their items.json in developer mode.
export const DEV_ITEMS_URL = "/game_test/rooms_scenes_models/House_appliances/modified_glb/";

export const HOUSE_URL = APP_MODE ? `${GAME_ASSETS_URL}Home_House.glb` : DEV_HOUSE_URL;

// The folder that holds items.json, the names of the items the house is made of.
export const ITEM_NAMES_URL = APP_MODE ? GAME_ASSETS_URL : DEV_ITEMS_URL;
