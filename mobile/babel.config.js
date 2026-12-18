module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // Must be listed last. react-native-reanimated's own plugin now just
    // forwards to this one (Reanimated 4 moved its Babel transform here).
    plugins: ['react-native-worklets/plugin'],
  };
};
