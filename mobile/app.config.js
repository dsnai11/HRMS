const fs = require("node:fs");
// Android push needs the Firebase file; without it the app still builds, just without push.
const googleServices = fs.existsSync(`${__dirname}/google-services.json`)
  ? "./google-services.json"
  : undefined;

module.exports = {
  expo: {
    name: "Laxmi India HRMS",
    slug: "laxmi-india-hrms",
    scheme: "laxmihrms",
    version: "1.0.0",
    // Phones and tablets may turn sideways; content stays centred at a readable width.
    orientation: "default",
    // Follows the phone's light or dark setting unless the person picks Day or Night in the app.
    userInterfaceStyle: "automatic",
    icon: "./assets/icon.png",
    web: { favicon: "./assets/favicon.png" },
    ios: {
      supportsTablet: true,
      bundleIdentifier: process.env.IOS_BUNDLE_ID || "com.laxmiindia.hrms",
      infoPlist: { ITSAppUsesNonExemptEncryption: false },
    },
    android: {
      ...(googleServices ? { googleServicesFile: googleServices } : {}),
      package: process.env.ANDROID_PACKAGE || "com.laxmiindia.hrms",
      adaptiveIcon: {
        foregroundImage: "./assets/android-icon-foreground.png",
        backgroundColor: "#ffffff",
        monochromeImage: "./assets/android-icon-monochrome.png",
      },
      // The microphone is used only for voice messages in candidate chats (see expo-audio below).
      blockedPermissions: ["android.permission.ACCESS_BACKGROUND_LOCATION"],
    },
    plugins: [
      "expo-router",
      "expo-secure-store",
      [
        "expo-image-picker",
        {
          photosPermission:
            "Your photos are used only when you choose a profile photo or send a photo in a chat with a candidate.",
          cameraPermission:
            "The camera is used only to take a selfie at punch time, a profile photo, or a photo to send in a chat with a candidate.",
          // Must not be false: false blocks the microphone on Android and removes the iPhone notice,
          // which would stop voice messages in candidate chats.
          microphonePermission:
            "The microphone is used only when you record a voice message in a chat with a candidate.",
        },
      ],
      "expo-notifications",
      [
        "expo-audio",
        {
          microphonePermission:
            "The microphone is used only when you record a voice message in a chat with a candidate.",
          recordAudioAndroid: true,
        },
      ],
      [
        "expo-local-authentication",
        {
          faceIDPermission:
            "Face ID is used only to unlock the app on this phone, if you turn it on.",
        },
      ],
      [
        "expo-camera",
        {
          cameraPermission:
            "The camera is used only to take a selfie when you punch in or out, if your company requires it.",
          recordAudioAndroid: false,
        },
      ],
      [
        "expo-location",
        {
          locationWhenInUsePermission:
            "Your location is used when you punch in or out to verify your workplace. If you are field staff and agree to it, it is also shared while you are punched in, with a notification showing, and never after you punch out.",
          // Field Force tracking (only field staff who agreed, only while punched in): it starts
          // while the app is open and continues with the iPhone's location indicator or the
          // Android "tracking on" notification. "Allow all the time" is still never asked for.
          isIosBackgroundLocationEnabled: true,
          isAndroidBackgroundLocationEnabled: false,
          isAndroidForegroundServiceEnabled: true,
        },
      ],
    ],
  },
};
