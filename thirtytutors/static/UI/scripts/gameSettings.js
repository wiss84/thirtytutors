// ThirtyTutors - game settings page (/game-world/settings?profile_id=<id>), reached from Settings on the game
// menu. The screen itself (Controls table, Save and Back) is settings_ui.js, which the in-game menu uses too.

import { mountSettings } from '/game_test/settings_ui.js';

const profileId = new URLSearchParams(window.location.search).get('profile_id');

mountSettings(document.getElementById('gameSettingsHost'), {
  onClose: () => {
    window.location.href = profileId ? `/game-world?profile_id=${encodeURIComponent(profileId)}` : '/landing';
  },
});
