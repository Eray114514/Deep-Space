// The two paces of the world. No imports: weather workers and tools read this as well.
//
// The sky (`hours`, CelestialClock) runs TIME_SCALE times real time: Rhea's day is an hour
// and twenty minutes of play. Air and water keep to the clock on the wall instead. They are
// counted in weather hours, one to each real minute, so that clouds, swell and storms go on
// at their own pace whatever the sky does. Both are read off one absolute hour, and agree
// in the hour of the title, whose clouds and turning station were chosen by eye.
export const TIME_SCALE = 20; // real seconds -> seconds of the sky
// A fresh departure starts in the same daylight as the title.
export const TITLE_HOURS = 1.3;
// Play starts at mid-morning under the station: half an hour of daylight to fly down into, where the
// title's own evening would be over before the ship is down. The jump is made while the picture is black.
export const SHIFT_HOURS = 19;
export const WEATHER_SCALE = 60; // real seconds -> seconds of the weather
const PACE = WEATHER_SCALE / TIME_SCALE;

export const weatherHoursAt = (hours) => TITLE_HOURS + (hours - TITLE_HOURS) * PACE;
export const skyHoursAt = (weatherHours) => TITLE_HOURS + (weatherHours - TITLE_HOURS) / PACE;
/** Real seconds, for what turns or blows at a speed of its own. */
export const realSecondsAt = (hours) => weatherHoursAt(hours) * 3600 / WEATHER_SCALE;
