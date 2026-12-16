// Platform limits. Verify against current Meta and Google docs at build time (DESIGN §18).
export const GROUP_MAX_FILES = 10;

export const IG_CAPTION_MAX_CHARS = 2200;
export const IG_HASHTAGS_MAX = 30;
export const IG_REEL_MIN_S = 3;
export const IG_REEL_MAX_S = 15 * 60;
export const IG_STORY_MAX_S = 60;
// Story image sent as a still video (DESIGN §10.1): Meta's story video length is 3 s to 60 s (§18).
export const IMAGE_VIDEO_MIN_S = 3;
export const IMAGE_VIDEO_MAX_S = 60;
export const IMAGE_VIDEO_DEFAULT_S = 6;
export const IMAGE_VIDEO_FPS = 30;
export const IG_IMAGE_RATIO_MIN = 4 / 5;
export const IG_IMAGE_RATIO_MAX = 1.91;

export const YT_TITLE_MAX_CHARS = 100;
export const YT_DESCRIPTION_MAX_BYTES = 5000;
export const YT_SHORT_MAX_S = 3 * 60;

export const VERTICAL_WIDTH = 1080;
export const VERTICAL_HEIGHT = 1920;

export const UPLOAD_MAX_BYTES = 10 * 1024 ** 3;
