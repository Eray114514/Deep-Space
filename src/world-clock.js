// The two paces of the world. No imports: weather workers and tools read this as well.
//
// The sky (`hours`, CelestialClock) runs TIME_SCALE times real time: Rhea's day is an hour
// and twenty minutes of play. Air and water keep to the clock on the wall instead. They are
// counted in weather hours, one to each real minute, so that clouds, swell and storms go on
// at their own pace whatever the sky does. Both are read off one absolute hour, and agree in
// the hour AGREED: to move it is to give every picture with an hour of its own other clouds.
export const TIME_SCALE = 20; // real seconds -> seconds of the sky
const AGREED = 1.3;
// Both hours are chosen for the light on Tianque, and go with the place it keeps over (longitude, station/sites.js).
export const TITLE_HOURS = 3.5;
// Play starts at mid-morning under the station: half an hour of daylight to fly down into, where the
// title's own evening would be over before the ship is down. The jump is made while the picture is black.
export const SHIFT_HOURS = 21.2;
export const WEATHER_SCALE = 60; // real seconds -> seconds of the weather
const PACE = WEATHER_SCALE / TIME_SCALE;

export const weatherHoursAt = (hours) => AGREED + (hours - AGREED) * PACE;
export const skyHoursAt = (weatherHours) => AGREED + (weatherHours - AGREED) / PACE;
/** Real seconds, for what turns or blows at a speed of its own. */
export const realSecondsAt = (hours) => weatherHoursAt(hours) * 3600 / WEATHER_SCALE;
