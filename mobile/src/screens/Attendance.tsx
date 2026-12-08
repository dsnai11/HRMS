import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import MapView, { Circle, Marker } from "react-native-maps";
import { StatusBar } from "expo-status-bar";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import * as Device from "expo-device";
import * as Crypto from "expo-crypto";
import Constants from "expo-constants";
import { CameraView, useCameraPermissions } from "expo-camera";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as Notifications from "expo-notifications";
import More, { HIDDEN_UNLESS, MENU, type Section } from "./More";
import TransferAck from "./TransferAck";
import {
  SESSION_KEY,
  biometricAvailable,
  biometricLockOn,
  confirmForPunch,
  setBiometricLock,
} from "../biometric";
import { T, applyBrand, brand, isDark, restoreBrand, restoreTheme, themed, useBrandVersion } from "../theme";
import { Avatar, Icon, type IconName, failure, success, tick } from "../ui";
import Animated, { FadeInDown, ZoomIn, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
type User = {
  id: number;
  name: string;
  role: string;
  must_change_password: boolean;
  email?: string | null;
  employee_code?: string | null;
  designation?: string | null;
  od_punch?: boolean;
  photo_at?: string | null;
};
type Shift = {
  id: number;
  workplace_name: string;
  in_at: string;
  out_at: string | null;
  required_out_at?: string | null;
  day_type?: "full_day" | "half_day" | null;
  half_day_reasons?: string;
  source?: string;
  od_purpose?: string | null;
};
const TABS = [
  ["Home", "home", "Home"],
  ["Profile", "person", "Profile"],
  ["OD", "briefcase", "OD"],
  ["My Attendance", "time", "Att Log"],
] as const;
type Profile = {
  user: User;
  company?: {
    id: number;
    name: string;
    branding?: {
      primary: string | null;
      accent: string | null;
      logo_url: string | null;
      updated_at: string | null;
    } | null;
    require_selfie?: boolean;
    require_biometric?: boolean;
  } | null;
  workplace: {
    name: string;
    radius: number;
    latitude?: number;
    longitude?: number;
  } | null;
  openShift: Shift | null;
  // Out of the office on duty during the open shift (OD Out), if so.
  openTrip?: { id: number; purpose: string; out_at: string } | null;
  od_allowed?: boolean;
  todayShift: Shift | null;
  device: { status: "pending" | "approved" | "revoked" } | null;
  // What the person may do; pages that need a right are shown only to people who have it.
  permissions?: string[];
};
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});
const API = (process.env.EXPO_PUBLIC_API_URL || "").replace(/\/$/, "");
// One outline icon per menu group.
const MENU_ICON: Record<string, IconName> = {
  Home: "home-outline",
  Attendance: "time-outline",
  "On duty (OD)": "briefcase-outline",
  "Leave & holidays": "sunny-outline",
  Approvals: "checkmark-done-outline",
  "Pay & tax": "wallet-outline",
  Employee: "person-outline",
  Growth: "trending-up-outline",
  Connect: "chatbubbles-outline",
  Hiring: "people-outline",
};
const KEY = SESSION_KEY;
const DEVICE_ID_KEY = "laxmi.hrms.device-id";
const DEVICE_SECRET_KEY = "laxmi.hrms.device-secret";
type Identity = { id: string; secret: string | null };
function Button({
  title,
  onPress,
  disabled = false,
  secondary = false,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[s.button, secondary && s.secondary, disabled && { opacity: 0.5 }]}
    >
      <Text style={[s.buttonText, secondary && { color: T.primary }]}>
        {title}
      </Text>
    </Pressable>
  );
}
// The phone's position for a punch. A reading the phone took in the last 20 seconds that
// is accurate enough is used at once; otherwise a new one (High is about 10 m, and much
// quicker to get than Highest).
async function locate(): Promise<Location.LocationObject> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== "granted")
    throw new Error(
      "Allow precise location in phone settings to record attendance.",
    );
  if (!(await Location.hasServicesEnabledAsync()))
    throw new Error("Turn on location services and retry.");
  const recent = await Location.getLastKnownPositionAsync({
    maxAge: 20000,
    requiredAccuracy: 30,
  }).catch(() => null);
  if (recent) return recent;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("GPS took too long. Move outdoors and retry.")),
          25000,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
// Wakes the GPS when the app opens, so a punch a moment later finds a fresh reading.
// Only when location is already allowed: it never asks.
let warming = false;
function warmGps() {
  if (warming) return;
  warming = true;
  void Location.getForegroundPermissionsAsync()
    .then((p) =>
      p.granted
        ? Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
        : null,
    )
    .catch(() => null)
    .finally(() => {
      warming = false;
    });
}
// Checked once per app start: it does not change while the app runs.
let rooted: Promise<boolean | null> | null = null;
const rootedCheck = () =>
  (rooted ??= Device.isRootedExperimentalAsync().catch(() => null));

export default function Attendance() {
  const insets = useSafeAreaInsets();
  // Colours from Appearance & branding: drawn again when they change.
  useBrandVersion();
  // Narrow phones (320–360 points wide) get less side padding.
  const narrow = useWindowDimensions().width < 380;
  const [token, setToken] = useState<string | null>(null),
    sessionRef = useRef<string | null>(null),
    locked = useRef(false),
    pushToken = useRef<string | null>(null),
    pushRegistered = useRef(false),
    identity = useRef<Identity | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [imgHeaders, setImgHeaders] = useState<Record<string, string>>({});
  // When the profile was last read from the server: a punch within a minute uses it as is.
  const profileAt = useRef(0);
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [nextPassword, setNextPassword] = useState("");
  const [changing, setChanging] = useState(false),
    [message, setMessage] = useState(""),
    [timezone, setTimezone] = useState("Asia/Kolkata");
  // Which screen the menu has open: the punch screen, or one of More's sections.
  const [view, setView] = useState<Section | "Punch">("Home"),
    [menuOpen, setMenuOpenNow] = useState(false),
    [menuClosing, setMenuClosing] = useState(false),
    [menuGroup, setMenuGroup] = useState<string | null | undefined>(undefined),
    [counts, setCounts] = useState({ alerts: 0, messages: 0 });
  // The menu slides in from the left over a dimming page, and slides back out when it
  // closes; the window stays up until the slide-out has finished.
  const menuX = useSharedValue(-340),
    menuShade = useSharedValue(0);
  const setMenuOpen = (open: boolean) => {
    if (open) {
      setMenuClosing(false);
      setMenuOpenNow(true);
      menuX.value = withTiming(0, { duration: 280 });
      menuShade.value = withTiming(1, { duration: 220 });
      return;
    }
    if (!menuOpen) return;
    setMenuOpenNow(false);
    setMenuClosing(true);
    menuX.value = withTiming(-340, { duration: 220 });
    menuShade.value = withTiming(0, { duration: 220 });
    setTimeout(() => setMenuClosing(false), 230);
  };
  const menuPanel = useAnimatedStyle(() => ({ transform: [{ translateX: menuX.value }] }));
  const menuDim = useAnimatedStyle(() => ({ opacity: menuShade.value }));
  // Fingerprint / face unlock: offered only on phones that have it set up.
  const [bio, setBio] = useState<{ available: boolean; on: boolean }>({
    available: false,
    on: false,
  });
  useEffect(() => {
    void (async () =>
      setBio({
        available: await biometricAvailable().catch(() => false),
        on: await biometricLockOn(),
      }))();
  }, []);
  const [cameraPermission, requestCamera] = useCameraPermissions();
  const selfieResolver = useRef<((photo: string | null) => void) | null>(null);
  const cameraRef = useRef<CameraView | null>(null);
  const [selfieOpen, setSelfieOpen] = useState(false);
  // "Mark IN / OUT": the person sees where the phone says they are and confirms.
  const [fix, setFix] = useState<{
    action: "in" | "out" | "od_out" | "od_in";
    address: string;
    accuracy: number;
    latitude: number;
    longitude: number;
  } | null>(null);
  const fixResolver = useRef<((ok: boolean) => void) | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  // OD (on duty) punch-in: the purpose typed on the punch screen.
  const [odPurpose, setOdPurpose] = useState("");
  async function confirmPlace(
    position: Location.LocationObject,
    action: "in" | "out" | "od_out" | "od_in",
  ): Promise<boolean> {
    // The sheet opens at once with the coordinates; the street address replaces them
    // when the phone has looked it up (that can take a few seconds on a slow network).
    const coords =
      position.coords.latitude.toFixed(5) +
      ", " +
      position.coords.longitude.toFixed(5);
    setFix({
      action,
      address: coords,
      accuracy: Math.round(position.coords.accuracy ?? 0),
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    });
    Location.reverseGeocodeAsync(position.coords)
      .then(([a]) => {
        const address = [a?.name, a?.street, a?.district, a?.city, a?.postalCode]
          .filter(Boolean)
          .join(", ");
        if (address)
          setFix((f) => (f && f.address === coords ? { ...f, address } : f));
      })
      .catch(() => {
        /* the coordinates stay */
      });
    return new Promise((resolve) => {
      fixResolver.current = resolve;
    });
  }
  const answerFix = (ok: boolean) => {
    setFix(null);
    fixResolver.current?.(ok);
  };
  // Resolves with a small JPEG (base64) or null if the person cancels.
  async function takeSelfie(): Promise<string | null> {
    if (!cameraPermission?.granted && !(await requestCamera()).granted)
      throw new Error(
        "Allow camera access in phone settings to take the selfie.",
      );
    setSelfieOpen(true);
    return new Promise((resolve) => {
      selfieResolver.current = resolve;
    });
  }
  async function captureSelfie() {
    let base64: string | null = null;
    try {
      const photo = await cameraRef.current?.takePictureAsync({
        quality: 0.7,
        skipProcessing: true,
        shutterSound: false,
      });
      // A full-resolution camera photo is several MB; 360 px wide is plenty to see a face
      // and keeps the punch small (about 15-25 KB), which matters for 5,000 people a day.
      if (photo?.uri) {
        const image = await ImageManipulator.manipulate(photo.uri)
          .resize({ width: 360 })
          .renderAsync();
        base64 =
          (
            await image.saveAsync({
              compress: 0.5,
              format: SaveFormat.JPEG,
              base64: true,
            })
          ).base64 ?? null;
      }
    } finally {
      setSelfieOpen(false);
      selfieResolver.current?.(base64);
    }
  }
  function cancelSelfie() {
    setSelfieOpen(false);
    selfieResolver.current?.(null);
  }
  // The phone's identity survives sign-out: the administrator approves this
  // specific phone once, and the secret proves later requests come from it.
  async function loadIdentity(): Promise<Identity> {
    if (identity.current) return identity.current;
    let id = await SecureStore.getItemAsync(DEVICE_ID_KEY);
    if (!id) {
      id = Crypto.randomUUID();
      await SecureStore.setItemAsync(DEVICE_ID_KEY, id);
    }
    identity.current = {
      id,
      secret: await SecureStore.getItemAsync(DEVICE_SECRET_KEY),
    };
    return identity.current;
  }
  async function clearSession() {
    sessionRef.current = null;
    setToken(null);
    setProfile(null);
    setPassword("");
    setNextPassword("");
    await SecureStore.deleteItemAsync(KEY);
  }
  async function api<T>(
    path: string,
    body?: object,
    session = sessionRef.current,
    method?: string,
  ): Promise<T> {
    if (
      !API ||
      (!API.startsWith("https://") && !(__DEV__ && API.startsWith("http://")))
    )
      throw new Error(
        "Company server is not configured. Contact your administrator.",
      );
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 90000);
    try {
      const response = await fetch(API + "/api" + path, {
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...(session ? { Authorization: "Bearer " + session } : {}),
          ...(identity.current?.secret
            ? {
                "X-Device-Id": identity.current.id,
                "X-Device-Secret": identity.current.secret,
              }
            : {}),
        },
        ...(body || method
          ? {
              method: method ?? "POST",
              ...(body ? { body: JSON.stringify(body) } : {}),
            }
          : {}),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 401 && path !== "/login") await clearSession();
        throw new Error(data.error || "Request failed.");
      }
      return data as T;
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError")
        throw new Error(
          "The showcase server may be waking up. Refresh attendance before retrying a punch.",
        );
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  // Android only: registers this phone for push. Quietly does nothing when the app was
  // built without Firebase, or the person declines notifications.
  async function registerPush(session: string) {
    if (Platform.OS !== "android") return;
    try {
      await Notifications.setNotificationChannelAsync("default", {
        name: "HR updates",
        importance: Notifications.AndroidImportance.DEFAULT,
      });
      let granted = (await Notifications.getPermissionsAsync()).granted;
      if (!granted)
        granted = (await Notifications.requestPermissionsAsync()).granted;
      if (!granted) return;
      const { data } = await Notifications.getDevicePushTokenAsync();
      if (typeof data !== "string" || !data) return;
      pushToken.current = data;
      await api(
        "/push/register",
        { token: data, platform: "android" },
        session,
      );
    } catch {
      /* push is a convenience; the in-app alerts still work */
    }
  }
  async function refresh(session = sessionRef.current) {
    if (!session) return;
    const p = await api<Profile>("/me", undefined, session);
    if (p.company?.branding) applyBrand(p.company.branding);
    setProfile(p);
    // Photos load with the same sign-in and phone headers as every request.
    setImgHeaders({
      Authorization: "Bearer " + session,
      ...(identity.current?.secret
        ? { "X-Device-Id": identity.current.id, "X-Device-Secret": identity.current.secret }
        : {}),
    });
    profileAt.current = Date.now();
    warmGps();
    if (!p.user.must_change_password && p.user.role !== "super_admin") {
      if (!pushRegistered.current) {
        pushRegistered.current = true;
        void registerPush(session);
      }
    }
  }
  // popup: also show a failure as a pop-up, for actions started away from the
  // message area (the Home punch button sits far above it).
  async function run(fn: () => Promise<void>, popup = false) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      const text =
        e instanceof Error ? e.message : "Unable to connect. Please retry.";
      setMessage(text);
      if (popup) {
        failure();
        Alert.alert("Attendance not recorded", text);
      }
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        await restoreBrand();
        // Day or Night as last chosen on this phone (or the phone's own setting).
        await restoreTheme();
        // Before sign-in: the company's colours and logo for the sign-in screen.
        void api<{ primary: string | null; accent: string | null; logo_url: string | null; updated_at: string | null }>(
          "/branding",
          undefined,
          null,
        )
          .then((b) => applyBrand(b))
          .catch(() => {});
        await loadIdentity();
        const saved = await SecureStore.getItemAsync(KEY);
        if (!mounted) return;
        sessionRef.current = saved;
        setToken(saved);
        const [config] = await Promise.all([
          api<{ timezone: string }>("/config", undefined, null),
          saved ? refresh(saved) : null,
        ]);
        setTimezone(config.timezone);
      } catch (e) {
        if (mounted)
          setMessage(
            e instanceof Error ? e.message : "Could not restore session.",
          );
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && sessionRef.current) void run(() => refresh());
    });
    return () => {
      mounted = false;
      subscription.remove();
    };
    // Initialization and foreground refresh read the current session ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const time = (value: string) =>
    new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone,
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  const login = () =>
    run(async () => {
      const device = await loadIdentity();
      const result = await api<{ token: string; deviceSecret?: string }>(
        "/login",
        {
          email: email.trim(),
          password,
          native: true,
          device: {
            id: device.id,
            platform: Platform.OS,
            model: Device.modelName ?? undefined,
            secret: device.secret ?? undefined,
          },
        },
        null,
      );
      if (result.deviceSecret) {
        await SecureStore.setItemAsync(DEVICE_SECRET_KEY, result.deviceSecret);
        device.secret = result.deviceSecret;
      }
      await SecureStore.setItemAsync(KEY, result.token);
      sessionRef.current = result.token;
      setToken(result.token);
      setPassword("");
      await refresh(result.token);
    });
  const logout = () =>
    run(async () => {
      if (pushToken.current)
        await api("/push/unregister", { token: pushToken.current }).catch(
          () => {},
        );
      pushRegistered.current = false;
      await api("/logout", {});
      await clearSession();
    });
  const changePassword = () =>
    run(async () => {
      await api("/password", {
        currentPassword: password,
        newPassword: nextPassword,
      });
      setPassword("");
      setNextPassword("");
      setChanging(false);
      await refresh();
      setMessage("Password updated.");
    });
  // od: an OD punch-in with this purpose. An OD shift's punch-out needs nothing extra:
  // the server knows the shift is OD and skips the workplace boundary.
  // trip: OD Out (leaving the office on duty, with a purpose) or OD In (back) in a shift.
  const punch = (
    popup = false,
    od?: string,
    trip?: { action: "od_out" | "od_in"; purpose?: string },
  ) =>
    run(async () => {
      // The GPS starts now, while the status check, fingerprint and selfie happen.
      const early = (await Location.getForegroundPermissionsAsync()).granted
        ? locate()
        : null;
      early?.catch(() => {});
      let current = profile;
      // A phone still waiting for approval asks again, so it works as soon as HR approves it.
      if (!current || Date.now() - profileAt.current > 60000 || current.device?.status !== "approved") {
        current = await api<Profile>("/me");
        setProfile(current);
        profileAt.current = Date.now();
        if (
          current.openShift?.id !== profile?.openShift?.id ||
          current.todayShift?.id !== profile?.todayShift?.id
        )
          throw new Error(
            "Attendance changed on another device. Review your status and tap again.",
          );
      }
      if (current.device?.status !== "approved")
        throw new Error(
          current.device?.status === "pending"
            ? "Your phone is waiting for administrator approval."
            : "This phone is not authorised. Ask your administrator.",
        );
      const ending = current.openShift ?? current.todayShift;
      const required = ending?.required_out_at;
      if (trip && !current.openShift) throw new Error("Punch in first.");
      if (
        !trip &&
        ending &&
        required &&
        Date.now() < Date.parse(required) &&
        !(await new Promise<boolean>((resolve) =>
          Alert.alert(
            "Punch out early?",
            "Your full day completes at " +
              time(required) +
              ". Punching out now marks this day as a half day.",
            [
              { text: "Stay", style: "cancel", onPress: () => resolve(false) },
              {
                text: "Punch out",
                style: "destructive",
                onPress: () => resolve(true),
              },
            ],
            { cancelable: true, onDismiss: () => resolve(false) },
          ),
        ))
      )
        return;
      if (current.company?.require_biometric) await confirmForPunch();
      let selfie: string | undefined;
      if (current.company?.require_selfie && !trip) {
        const photo = await takeSelfie();
        if (!photo) throw new Error("A selfie is needed to punch.");
        selfie = photo;
      }
      let position = await (early ?? locate());
      if (AppState.currentState !== "active")
        throw new Error("Keep the app open while recording attendance.");
      const action = trip?.action ?? (ending ? "out" : "in");
      if (od && action === "out")
        throw new Error("You are already punched in today.");
      if (!(await confirmPlace(position, action))) return;
      // The server takes readings up to a minute old; take a new one after a long pause.
      if (Date.now() - position.timestamp > 40000)
        position = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        });
      let recorded: Shift & {
        trip?: { id: number; purpose: string; out_at: string; status: string };
      };
      try {
        recorded = await api("/punch", {
          action,
          ...(od ? { od: { purpose: od } } : {}),
          ...(trip?.purpose ? { purpose: trip.purpose } : {}),
          ...(selfie ? { selfie } : {}),
          ...(current.company?.require_biometric ? { biometric: true } : {}),
          location: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy,
            timestamp: position.timestamp,
            mocked: position.mocked === true,
          },
          signals: {
            emulator: !Device.isDevice,
            rooted: await rootedCheck(),
            platform: Platform.OS,
            osVersion: Device.osVersion ?? undefined,
            appVersion: Constants.expoConfig?.version,
          },
        });
      } catch (e) {
        await refresh().catch(() => {});
        throw e;
      }
      // Show the new state straight away; the full status reloads behind it.
      setProfile((p) => {
        if (!p) return p;
        const { trip: visit, ...shift } = recorded;
        if (trip)
          return {
            ...p,
            openShift: shift,
            openTrip: visit?.status === "open" ? visit : null,
          };
        return action === "in"
          ? { ...p, openShift: shift, todayShift: null }
          : { ...p, openShift: null, openTrip: null, todayShift: shift };
      });
      void refresh().catch(() => {});
      success();
      const odShift = od || ending?.source === "od_punch";
      if (od || trip) setOdPurpose("");
      if (trip) {
        Alert.alert(
          trip.action === "od_out" ? "OD Out recorded" : "OD In recorded",
          trip.action === "od_out"
            ? "You are out on duty. Tap OD In when you are back, or punch out wherever you finish."
            : "Welcome back. Your OD trip is sent to your manager for approval.",
        );
        return;
      }
      Alert.alert(
        "Attendance recorded",
        odShift
          ? action === "in"
            ? "You are punched in on duty (OD). Punch out from wherever you finish."
            : "You are punched out. Your OD day is sent to your manager for approval."
          : action === "in"
            ? "You are punched in. Have a good workday."
            : "You are punched out. Your working hours are saved.",
      );
    }, popup);
  const onCounts = useCallback(
    (alerts: number, messages: number) => setCounts({ alerts, messages }),
    [],
  );
  // For images and file links: the server address and the same headers api() sends.
  const files = useMemo(
    () => ({
      base: API,
      headers: (): Record<string, string> => ({
        ...(sessionRef.current
          ? { Authorization: "Bearer " + sessionRef.current }
          : {}),
        ...(identity.current?.secret
          ? {
              "X-Device-Id": identity.current.id,
              "X-Device-Secret": identity.current.secret,
            }
          : {}),
      }),
    }),
    [],
  );
  const moreApi = useMemo(
    () =>
      <T,>(path: string, body?: object, method?: string) =>
        api<T>(path, body, sessionRef.current, method),
    // api reads only refs and state setters, so the first one stays valid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  // The signed-in person's photo, with the same headers as every other request.
  const photoUri = profile?.user.photo_at
    ? `${API}/api/people/${profile.user.id}/photo?v=${encodeURIComponent(profile.user.photo_at)}`
    : null;
  const open = profile?.openShift,
    done = profile?.todayShift;
  const trip = profile?.openTrip ?? null;
  const odOpen = open?.source === "od_punch",
    odDone = !open && done?.od_purpose != null;
  const passwordScreen = profile?.user.must_change_password || changing;
  const employeeView =
    !!profile && !passwordScreen && profile.user.role !== "super_admin";
  const fixWord =
    fix?.action === "od_out"
      ? "OD Out"
      : fix?.action === "od_in"
        ? "OD In"
        : fix?.action === "out"
          ? "Punch Out"
          : "Punch In";
  // Side menu: pages that need a right appear only for people who have it.
  const rights = profile?.permissions ?? [];
  const menu = MENU.map(
    ([group, items]) =>
      [
        group,
        items.filter(([id]) => {
          const need = id === "Punch" ? undefined : HIDDEN_UNLESS[id];
          return !need || need.some((p) => rights.includes(p));
        }),
      ] as [string, (typeof items)[number][]],
  ).filter(([, items]) => items.length > 0);
  // One group open at a time, starting with the group of the current page.
  const currentGroup = menu.find(([, items]) => items.some(([id]) => id === view))?.[0] ?? null;
  const shownGroup = menuGroup === undefined ? currentGroup : menuGroup;
  const toggleGroup = (group: string) => {
    tick();
    setMenuGroup(shownGroup === group ? null : group);
  };
  // The raised red circle glides along the bar to the chosen tab.
  const [tabBarW, setTabBarW] = useState(0);
  const tabIndex = TABS.findIndex(([id]) => id === view);
  const tabX = useSharedValue(0);
  useEffect(() => {
    if (tabIndex < 0 || !tabBarW) return;
    const itemW = (tabBarW - 16) / TABS.length;
    tabX.value = withSpring(8 + tabIndex * itemW + itemW / 2 - 27, { damping: 18, stiffness: 180 });
  }, [tabIndex, tabBarW, tabX]);
  const tabCircle = useAnimatedStyle(() => ({ transform: [{ translateX: tabX.value }] }));
  const goTo = (id: Section | "Punch") => {
    setView(id);
    setMenuGroup(undefined);
    setMenuOpen(false);
  };
  return (
    <SafeAreaView style={s.safe} edges={employeeView ? ["top", "left", "right"] : undefined}>
      <StatusBar style={isDark() || (menuOpen && employeeView) ? "light" : "dark"} />
      <Modal
        visible={selfieOpen}
        animationType="slide"
        onRequestClose={cancelSelfie}
      >
        <View style={{ flex: 1, backgroundColor: "#000" }}>
          <CameraView ref={cameraRef} style={{ flex: 1 }} facing="front" />
          <View style={{ padding: 20, gap: 12, backgroundColor: "#000" }}>
            <Text style={{ color: "#fff", textAlign: "center" }}>
              Face the camera and tap Take selfie.
            </Text>
            <Button title="Take selfie" onPress={() => void captureSelfie()} />
            <Button title="Cancel" secondary onPress={cancelSelfie} />
          </View>
        </View>
      </Modal>
      {employeeView && profile && <TransferAck api={moreApi} />}
      {employeeView && profile && (
        <View style={s.topbar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open menu"
            onPress={() => setMenuOpen(true)}
            hitSlop={10}
          >
            <Icon name="menu" size={28} color="#fff" />
          </Pressable>
          <View style={{ flex: 1 }} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Alerts"
            onPress={() => setView("Alerts")}
            hitSlop={10}
          >
            <View>
              <Icon name="notifications-outline" size={25} color="#fff" />
              {counts.alerts ? (
                <View style={s.bellBadge}>
                  <Text style={s.bellBadgeText}>{counts.alerts > 99 ? "99+" : counts.alerts}</Text>
                </View>
              ) : null}
            </View>
          </Pressable>
          <Avatar name={profile.user.name} uri={photoUri} headers={imgHeaders} size={40} />
          <View style={{ maxWidth: 170 }}>
            <Text style={s.barCode}>
              {profile.user.employee_code || profile.user.name}
            </Text>
            <Text style={s.barSub} numberOfLines={2}>
              {profile.user.designation ||
                (profile.user.employee_code ? profile.user.name : "")}
            </Text>
          </View>
        </View>
      )}
      <Modal
        visible={(menuOpen || menuClosing) && employeeView}
        transparent
        animationType="none"
        onRequestClose={() => setMenuOpen(false)}
      >
        <View style={s.menuWrap}>
          {/* The page dims while the menu slides in from the left edge. */}
          <Animated.View style={[s.menuShade, menuDim]} pointerEvents="none" />
          <Animated.View style={[s.menu, menuPanel]}>
            <ScrollView>
              {profile && (
                <View style={[s.menuUser, { paddingTop: insets.top + 10 }]}>
                  <Text style={s.menuCompany} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{(profile.company?.name ?? "Laxmi India Finance").toUpperCase()}</Text>
                  <View style={s.menuAvatarRing}>
                    <Avatar name={profile.user.name} uri={photoUri} headers={imgHeaders} size={64} />
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open my profile"
                    onPress={() => goTo("Profile")}
                    style={({ pressed }) => [s.menuUserCard, pressed && { opacity: 0.8 }]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={s.menuName} numberOfLines={1}>{profile.user.name}</Text>
                      {!!profile.user.email && (
                        <Text style={s.menuSub} numberOfLines={1}>{profile.user.email}</Text>
                      )}
                      {!!profile.user.designation && (
                        <Text style={s.menuSub} numberOfLines={1}>{profile.user.designation}</Text>
                      )}
                    </View>
                    <View style={s.menuUserGo}>
                      <Icon name="chevron-forward" size={16} color="#fff" />
                    </View>
                  </Pressable>
                </View>
              )}
              {menu.map(([group, items]) => {
                const iconName = MENU_ICON[group] ?? "ellipse-outline";
                const here = items.some(([id]) => id === view);
                // A group with one page is a plain link; there is nothing to drop down.
                if (items.length === 1)
                  return (
                    <Pressable
                      key={group}
                      accessibilityRole="button"
                      style={[s.menuGroupRow, here && s.menuRowOn]}
                      onPress={() => goTo(items[0][0])}
                    >
                      <Icon name={iconName} size={20} color={here ? T.primaryText : T.muted} />
                      <Text style={[s.menuGroup, here && s.menuTextOn]}>{items[0][1]}</Text>
                    </Pressable>
                  );
                const open = shownGroup === group;
                const waiting = items.reduce(
                  (n, [id]) => n + (id === "Messages" ? counts.messages : id === "Alerts" ? counts.alerts : 0),
                  0,
                );
                return (
                  <View key={group}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: open }}
                      style={s.menuGroupRow}
                      onPress={() => toggleGroup(group)}
                    >
                      <Icon name={iconName} size={20} color={here ? T.primaryText : T.muted} />
                      <Text style={[s.menuGroup, here && s.menuTextOn]}>{group}</Text>
                      {!open && waiting > 0 && (
                        <View style={s.menuCount}>
                          <Text style={s.menuCountText}>{waiting}</Text>
                        </View>
                      )}
                      <Icon name={open ? "chevron-up" : "chevron-down"} size={16} color={T.faint} />
                    </Pressable>
                    {open && (
                      <Animated.View entering={FadeInDown.duration(160)} style={s.menuChildren}>
                        {items.map(([id, label]) => {
                          const count = id === "Messages" ? counts.messages : id === "Alerts" ? counts.alerts : 0;
                          return (
                            <Pressable
                              key={id}
                              accessibilityRole="button"
                              onPress={() => goTo(id)}
                              style={[s.menuItem, view === id && s.menuRowOn]}
                            >
                              <Text style={[s.menuText, view === id && s.menuTextOn]}>{label}</Text>
                              {count > 0 && (
                                <View style={s.menuCount}>
                                  <Text style={s.menuCountText}>{count}</Text>
                                </View>
                              )}
                            </Pressable>
                          );
                        })}
                      </Animated.View>
                    )}
                  </View>
                );
              })}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: shownGroup === "Account" }}
                style={s.menuGroupRow}
                onPress={() => toggleGroup("Account")}
              >
                <Icon name="settings-outline" size={20} color={T.muted} />
                <Text style={s.menuGroup}>Account</Text>
                <Icon name={shownGroup === "Account" ? "chevron-up" : "chevron-down"} size={16} color={T.faint} />
              </Pressable>
              {shownGroup === "Account" && (
                <Animated.View entering={FadeInDown.duration(160)} style={s.menuChildren}>
                  {bio.available && (
                    <Pressable
                      style={s.menuItem}
                      accessibilityRole="switch"
                      accessibilityState={{ checked: bio.on }}
                      onPress={() =>
                        void (async () => {
                          const r = await setBiometricLock(!bio.on);
                          setBio((b) => ({ ...b, on: r.on }));
                          if (r.error)
                            Alert.alert("Fingerprint / face unlock", r.error);
                        })()
                      }
                    >
                      <Text style={s.menuText}>
                        Fingerprint / face unlock: {bio.on ? "On" : "Off"}
                      </Text>
                    </Pressable>
                  )}
                  <Pressable
                    style={s.menuItem}
                    accessibilityRole="button"
                    onPress={() => {
                      setMenuOpen(false);
                      setChanging(true);
                    }}
                  >
                    <Text style={s.menuText}>Change Password</Text>
                  </Pressable>
                </Animated.View>
              )}
              <View style={s.menuRule} />
              <Pressable
                style={s.menuGroupRow}
                accessibilityRole="button"
                onPress={() => {
                  setMenuOpen(false);
                  void logout();
                }}
              >
                <Icon name="log-out-outline" size={20} color={T.danger} />
                <Text style={[s.menuGroup, { color: T.danger }]}>Log Out</Text>
              </Pressable>
              <Text style={s.menuVersion}>
                Version {Constants.expoConfig?.version ?? ""}
              </Text>
            </ScrollView>
          </Animated.View>
          <Pressable
            style={{ flex: 1 }}
            accessibilityLabel="Close menu"
            onPress={() => setMenuOpen(false)}
          />
        </View>
      </Modal>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={[s.scroll, narrow && s.scrollNarrow]}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            token ? (
              <RefreshControl
                refreshing={busy}
                onRefresh={() => void run(() => refresh())}
              />
            ) : undefined
          }
        >
          {!employeeView && (
            <View style={s.brand}>
              <View style={s.logoChip}>
                <Image
                  source={brand.logo_url ? { uri: API + brand.logo_url } : require("../../assets/logo.png")}
                  style={s.logo}
                  resizeMode="contain"
                  accessibilityIgnoresInvertColors
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.brandName} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                  {profile?.company?.name ?? "Laxmi India Finance Ltd."}
                </Text>
              </View>
            </View>
          )}
          {loading ? (
            <ActivityIndicator size="large" color={T.primary} />
          ) : !token ? (
            <>
              <Text style={s.title}>Your workplace, in one place</Text>
              <Text style={s.subtitle}>
                Attendance, leave, pay and requests.
              </Text>
              <Text style={s.subtitle}>
                Sign in to record attendance at your assigned workplace.
              </Text>
              {!!message && (
                <Text accessibilityRole="alert" style={s.message}>
                  {message}
                </Text>
              )}
              <View style={s.card}>
                <Text style={s.label}>Email address</Text>
                <TextInput
                  accessibilityLabel="Email address"
                  style={s.input}
                  autoCapitalize="none"
                  autoCorrect={false}
                  spellCheck={false}
                  autoComplete="username"
                  keyboardType="email-address"
                  value={email}
                  onChangeText={setEmail}
                />
                <Text style={s.label}>Password</Text>
                <View>
                  <TextInput
                    accessibilityLabel="Password"
                    style={[s.input, { paddingRight: 56 }]}
                    secureTextEntry={!showPassword}
                    autoComplete="current-password"
                    value={password}
                    onChangeText={setPassword}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      showPassword ? "Hide password" : "Show password"
                    }
                    onPress={() => setShowPassword(!showPassword)}
                    style={s.eye}
                    hitSlop={10}
                  >
                    <Text style={s.eyeText}>
                      {showPassword ? "Hide" : "Show"}
                    </Text>
                  </Pressable>
                </View>
                <Button
                  title={busy ? "Signing in…" : "Sign in →"}
                  onPress={login}
                  disabled={busy || !email || !password}
                />
                <Button
                  title="Forgot password?"
                  secondary
                  disabled={busy || !email}
                  onPress={() =>
                    run(async () => {
                      const r = await api<{ message: string }>(
                        "/forgot-password",
                        { email: email.trim() },
                        null,
                      );
                      setMessage(r.message);
                    })
                  }
                />
              </View>
              <Text style={s.note}>
                Your administrator provides your first sign-in credentials.
                Location is requested only when you punch in or out.
              </Text>
            </>
          ) : !profile ? (
            <View style={s.card}>
              <Text style={s.subtitle}>
                Connect to the company server to load your attendance.
              </Text>
              <Button
                title="Retry connection"
                onPress={() => void run(() => refresh())}
                disabled={busy}
              />
              <Button
                title="Sign out"
                onPress={logout}
                disabled={busy}
                secondary
              />
            </View>
          ) : passwordScreen ? (
            <>
              <Text style={s.title}>Make it yours.</Text>
              <Text style={s.subtitle}>
                Choose a password of at least 12 characters.
              </Text>
              <View style={s.card}>
                <Text style={s.label}>Current password</Text>
                <TextInput
                  accessibilityLabel="Current password"
                  style={s.input}
                  secureTextEntry
                  autoComplete="current-password"
                  value={password}
                  onChangeText={setPassword}
                />
                <Text style={s.label}>New password</Text>
                <TextInput
                  accessibilityLabel="New password"
                  style={s.input}
                  secureTextEntry
                  autoComplete="new-password"
                  value={nextPassword}
                  onChangeText={setNextPassword}
                />
                <Button
                  title="Save password"
                  onPress={changePassword}
                  disabled={busy || nextPassword.length < 12}
                />
                {!profile.user.must_change_password && (
                  <Button
                    title="Cancel"
                    secondary
                    disabled={busy}
                    onPress={() => {
                      setChanging(false);
                      setPassword("");
                      setNextPassword("");
                    }}
                  />
                )}
              </View>
              <Button
                title="Sign out"
                secondary
                onPress={logout}
                disabled={busy}
              />
            </>
          ) : profile.user.role === "super_admin" ? (
            <View style={s.card}>
              <Text style={s.heading}>Administrator account</Text>
              <Text style={s.subtitle}>
                Use the company web portal to manage employees, workplaces and
                attendance.
              </Text>
              <Button title="Sign out" onPress={logout} disabled={busy} />
            </View>
          ) : (
            <>
              {view !== "Punch" ? (
                <More
                  api={moreApi}
                  userId={profile.user.id}
                  section={view}
                  onSection={setView}
                  onPunch={() => setView("Punch")}
                  onSlidePunch={() => punch(true)}
                  onCounts={onCounts}
                  files={files}
                  onSignOut={() => void logout()}
                  onPassword={() => setChanging(true)}
                  onProfileChanged={() => void refresh().catch(() => {})}
                  permissions={profile.permissions ?? []}
                  userName={profile.user.name}
                  companyName={profile.company?.name ?? ""}
                />
              ) : (
                <>
                  <Text style={s.crumb}>Attendance / Punch In / Out</Text>
                  <View style={s.card}>
                    <Text style={s.badge}>
                      {open
                        ? "● WORKING NOW"
                        : done
                          ? "✓ PUNCHED OUT"
                          : "○ NOT PUNCHED IN"}
                    </Text>
                    <Text style={s.heading}>
                      {open
                        ? "Your shift is in progress"
                        : done
                          ? "Today's shift is recorded"
                          : "Ready to begin?"}
                    </Text>
                    <Text style={s.siteName}>
                      {open?.workplace_name ||
                        done?.workplace_name ||
                        profile.workplace?.name ||
                        "No workplace assigned"}
                    </Text>
                    <Text style={s.subtitle}>
                      {odOpen
                        ? "On duty (OD) since " +
                          time(open.in_at) +
                          ": " +
                          open.od_purpose +
                          ". Punch out from wherever you finish; no workplace boundary."
                        : odDone
                          ? "OD punched out at " +
                            time(done.out_at ?? done.in_at) +
                            ". " +
                            (done.source === "od_punch"
                              ? "Waiting for your manager's approval."
                              : done.source === "on_duty"
                                ? "Approved as a full day on duty."
                                : "Not approved.")
                          : open && trip
                            ? "Out on duty since " +
                              time(trip.out_at) +
                              ": " +
                              trip.purpose +
                              ". Tap OD In when you are back, or punch out wherever you finish."
                            : open
                              ? "Started " +
                                time(open.in_at) +
                                ". End your shift at this same workplace" +
                                (open.required_out_at
                                  ? " after " +
                                    time(open.required_out_at) +
                                    " for a full day."
                                  : ".")
                              : done
                                ? "Punched out at " +
                                  time(done.out_at ?? done.in_at) +
                                  (done.day_type === "half_day"
                                    ? " · half day"
                                    : "") +
                                  ". Punched out by mistake? Tap below at the workplace to replace it with the latest time."
                                : "You must be inside your assigned " +
                                  (profile.workplace?.radius || "—") +
                                  " m boundary."}
                    </Text>
                    {profile.device?.status !== "approved" && (
                      <View style={s.callout}>
                        <Text style={s.note}>
                          {profile.device?.status === "pending"
                            ? "This phone is waiting for your administrator to approve it. Pull down to refresh once approved."
                            : "This phone is not registered for attendance. Sign out and sign in again, or contact your administrator."}
                        </Text>
                      </View>
                    )}
                    <View style={s.callout}>
                      <Text style={s.note}>
                        {odOpen || trip
                          ? "We record a fresh GPS reading and the time when you punch out."
                          : "We check a fresh GPS reading when you tap below. Enable precise location and stay inside the workplace boundary."}
                      </Text>
                    </View>
                    {!odDone && (
                      <Button
                        title={
                          busy
                            ? "Checking attendance…"
                            : odOpen
                              ? "OD punch out"
                              : open && trip
                                ? "Punch out here (ends OD)"
                                : open
                                  ? "Punch out"
                                  : done
                                    ? "Update punch-out"
                                    : "Punch in"
                        }
                        onPress={() => void punch()}
                        disabled={
                          busy ||
                          profile.device?.status !== "approved" ||
                          (!open && !done && !profile.workplace)
                        }
                      />
                    )}
                    {open && !odOpen && profile.od_allowed && (
                      <View style={s.odBox}>
                        {trip ? (
                          <>
                            <Text style={s.label}>Back in the office?</Text>
                            <Button
                              title={
                                busy
                                  ? "Checking attendance…"
                                  : "OD In (I am back)"
                              }
                              secondary
                              onPress={() =>
                                void punch(false, undefined, {
                                  action: "od_in",
                                })
                              }
                              disabled={
                                busy || profile.device?.status !== "approved"
                              }
                            />
                          </>
                        ) : (
                          <>
                            <Text style={s.label}>
                              Going out for work? (OD Out)
                            </Text>
                            <Text style={s.note}>
                              Record when you leave the office on duty. Tap OD
                              In when you are back; your manager approves the
                              trip.
                            </Text>
                            <TextInput
                              accessibilityLabel="Purpose of the OD"
                              style={s.input}
                              placeholder="Purpose, e.g. Bank deposit, SBI MI Road"
                              maxLength={200}
                              value={odPurpose}
                              onChangeText={setOdPurpose}
                            />
                            <Button
                              title={busy ? "Checking attendance…" : "OD Out"}
                              secondary
                              onPress={() =>
                                void punch(false, undefined, {
                                  action: "od_out",
                                  purpose: odPurpose.trim(),
                                })
                              }
                              disabled={
                                busy ||
                                !odPurpose.trim() ||
                                profile.device?.status !== "approved"
                              }
                            />
                          </>
                        )}
                      </View>
                    )}
                    {!open && !done && profile.od_allowed && (
                      <View style={s.odBox}>
                        <Text style={s.label}>On duty outside today? (OD)</Text>
                        <Text style={s.note}>
                          Punch in from wherever you are. Your manager approves
                          the day after you punch out.
                        </Text>
                        <TextInput
                          accessibilityLabel="Purpose of the OD"
                          style={s.input}
                          placeholder="Purpose, e.g. Client visit, Kota"
                          maxLength={200}
                          value={odPurpose}
                          onChangeText={setOdPurpose}
                        />
                        <Button
                          title={
                            busy ? "Checking attendance…" : "OD punch in"
                          }
                          secondary
                          onPress={() => void punch(false, odPurpose.trim())}
                          disabled={
                            busy ||
                            !odPurpose.trim() ||
                            profile.device?.status !== "approved" ||
                            !profile.workplace
                          }
                        />
                      </View>
                    )}
                    <Button
                      title="My Attendance"
                      secondary
                      onPress={() => setView("My Attendance")}
                    />
                  </View>
                  <Text style={s.note}>
                    Location is captured only at punch-in and punch-out. No
                    background tracking. Pull down to refresh.
                  </Text>
                </>
              )}
            </>
          )}
          {!!message && !!token && (
            <Text accessibilityRole="alert" style={s.message}>
              {message}
            </Text>
          )}
          <Text style={s.footer}>LAXMI INDIA FINANCE LTD.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
      {employeeView && (
        <View
          style={[s.tabBar, { paddingBottom: insets.bottom + 6 }]}
          onLayout={(e) => setTabBarW(e.nativeEvent.layout.width)}
        >
          {tabIndex >= 0 && tabBarW > 0 && <Animated.View pointerEvents="none" style={[s.tabCircle, tabCircle]} />}
          {TABS.map(([id, icon, label]) => (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityState={{ selected: view === id }}
              onPress={() => {
                if (view !== id) tick();
                setView(id);
              }}
              style={[s.tabItem, view === id && s.tabItemOn]}
            >
              <Animated.View
                key={view === id ? "on" : "off"}
                entering={view === id ? ZoomIn.springify().damping(14) : undefined}
                style={[s.tabBubble, view === id && s.tabBubbleOn]}
              >
                <Icon
                  name={(view === id ? icon : `${icon}-outline`) as IconName}
                  size={view === id ? 24 : 22}
                  color={view === id ? "#fff" : T.muted}
                />
              </Animated.View>
              <Text
                numberOfLines={1}
                style={[s.tabLabel, view === id && { color: isDark() ? T.primaryText : T.primaryDark }]}
              >
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <Modal
        visible={!!fix}
        transparent
        animationType="slide"
        onRequestClose={() => answerFix(false)}
      >
        <View style={s.sheetWrap}>
          <View style={s.sheet}>
            <View style={s.sheetHandle} />
            <Text style={s.sheetTitle}>Confirm {fixWord}</Text>
            <Text style={s.note}>Check your location, then confirm.</Text>
            {/* iPhone shows Apple Maps. Android shows the address only until the app
                has a Google Maps key (set it in app.config.js before launch). */}
            {Platform.OS === "ios" && fix && (
              <MapView
                style={s.map}
                accessibilityLabel={"Map of where you are: " + fix.address}
                initialRegion={{
                  latitude: fix.latitude,
                  longitude: fix.longitude,
                  latitudeDelta: 0.006,
                  longitudeDelta: 0.006,
                }}
                scrollEnabled={false}
                zoomEnabled={false}
                rotateEnabled={false}
                pitchEnabled={false}
              >
                <Marker
                  coordinate={{ latitude: fix.latitude, longitude: fix.longitude }}
                  pinColor={T.primary}
                />
                {profile?.workplace?.latitude != null &&
                  profile.workplace.longitude != null &&
                  fix.action !== "od_out" && (
                    <Circle
                      center={{
                        latitude: profile.workplace.latitude,
                        longitude: profile.workplace.longitude,
                      }}
                      radius={profile.workplace.radius}
                      strokeColor="rgba(200,16,46,0.7)"
                      fillColor="rgba(200,16,46,0.12)"
                    />
                  )}
              </MapView>
            )}
            <View style={s.pinRow}>
              <View style={s.pinIcon}>
                <Icon name="location" size={20} color={T.primaryText} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.sheetAddress}>{fix?.address}</Text>
                <Text style={s.note}>
                  Accurate to about {fix?.accuracy} m ·{" "}
                  {profile?.workplace?.name ?? "your workplace"}
                </Text>
              </View>
            </View>
            <Button title={`Confirm ${fixWord}`} onPress={() => answerFix(true)} />
            <Button title="Cancel" secondary onPress={() => answerFix(false)} />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
const s = themed(() => StyleSheet.create({
  safe: { flex: 1, backgroundColor: T.fill },
  scrollNarrow: { padding: 16 },
  scroll: {
    flexGrow: 1,
    padding: 26,
    maxWidth: 600,
    width: "100%",
    alignSelf: "center",
    gap: 14,
  },
  brand: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 14,
    marginBottom: 28,
  },
  // White behind the logo, so its dark artwork stays visible in Night mode.
  logoChip: {
    backgroundColor: "#ffffff",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: T.line,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  logo: { width: 62, height: 26 },
  brandName: { fontSize: 18, fontWeight: "700", color: T.ink },
  eyebrow: { fontSize: 10, letterSpacing: 1.5, color: T.muted, marginTop: 4 },
  title: {
    fontSize: 35,
    fontWeight: "600",
    letterSpacing: -1.2,
    color: T.ink,
  },
  subtitle: { fontSize: 14, color: T.muted, lineHeight: 23 },
  card: {
    backgroundColor: T.surface,
    borderWidth: 1,
    borderColor: T.line,
    borderRadius: 20,
    padding: 23,
    gap: 15,
  },
  label: { fontSize: 12, fontWeight: "600", color: T.body },
  input: {
    backgroundColor: T.fill,
    borderColor: T.line,
    borderWidth: 1,
    borderRadius: 10,
    padding: 15,
    color: T.ink,
    fontSize: 16,
  },
  button: {
    paddingVertical: 17,
    paddingHorizontal: 22,
    backgroundColor: T.primary,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 6,
  },
  secondary: { backgroundColor: T.softer },
  buttonText: { fontSize: 15, color: "#fff", fontWeight: "600" },
  note: { color: T.muted, fontSize: 12, lineHeight: 20 },
  heading: {
    color: T.ink,
    fontSize: 25,
    fontWeight: "600",
    letterSpacing: -0.5,
  },
  badge: {
    color: T.primaryDark,
    fontSize: 10,
    letterSpacing: 1.3,
    fontWeight: "600",
    marginBottom: 10,
  },
  siteName: { fontWeight: "600", fontSize: 15, color: T.body },
  callout: { backgroundColor: T.fill, borderRadius: 10, padding: 15 },
  odBox: {
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: T.line,
    paddingTop: 14,
  },
  tabs: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  crumb: {
    backgroundColor: T.surface,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    fontWeight: "600",
    color: T.ink,
  },
  topbar: {
    backgroundColor: "#24262f",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  burger: { color: "#fff", fontSize: 26 },
  bell: { color: "#fff", fontSize: 18 },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: T.border,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: T.primary, fontWeight: "700" },
  barCode: { color: "#fff", fontWeight: "700", fontSize: 16 },
  barSub: { color: "#d7d8df", fontSize: 11 },
  eye: {
    position: "absolute",
    right: 6,
    top: 0,
    bottom: 0,
    minWidth: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  eyeText: { color: T.primary, fontSize: 14, fontWeight: "700" },
  menuUserCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  menuUserGo: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.18)",
  },
  menuUser: {
    backgroundColor: T.primaryDeeper,
    paddingTop: 48,
    paddingHorizontal: 18,
    paddingBottom: 16,
    gap: 2,
  },
  menuAvatar: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: T.surface,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
  },
  menuAvatarText: { color: T.primaryDark, fontWeight: "800", fontSize: 18 },
  menuAvatarRing: { alignSelf: "flex-start", padding: 3, borderRadius: 40, backgroundColor: T.surface },
  menuGroupRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 50, paddingHorizontal: 18 },
  menuRowOn: { backgroundColor: T.softer },
  menuChildren: { marginLeft: 27, paddingLeft: 8, marginBottom: 6, borderLeftWidth: 1, borderLeftColor: T.line },
  menuTextOn: { color: T.primaryText, fontWeight: "700" },
  menuRule: { height: 1, backgroundColor: T.line, marginHorizontal: 18, marginTop: 8 },
  menuCount: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, alignItems: "center", justifyContent: "center", backgroundColor: T.primary },
  menuCountText: { color: "#fff", fontSize: 11, fontWeight: "800" },
  bellBadge: {
    position: "absolute",
    top: -6,
    right: -10,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: T.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  bellBadgeText: { color: T.primaryDark, fontSize: 11, fontWeight: "800" },
  menuName: { color: "#fff", fontWeight: "800", fontSize: 17 },
  menuCompany: {
    color: "#fff",
    fontWeight: "800",
    letterSpacing: 1.5,
    fontSize: 12,
    marginBottom: 12,
  },
  menuSub: { color: T.onPrimarySoft, fontSize: 12 },
  menuVersion: {
    color: T.faint,
    fontSize: 11,
    textAlign: "center",
    marginTop: 18,
  },
  tabBar: {
    flexDirection: "row",
    backgroundColor: T.surface,
    borderTopWidth: 1,
    borderColor: T.line,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 6,
    borderRadius: 14,
  },
  tabItemOn: {},
  // The chosen tab's icon sits raised in a red circle.
  tabBubble: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  tabBubbleOn: {
    width: 54,
    height: 54,
    borderRadius: 27,
    marginTop: -26,
  },
  // Drawn once under the tab icons and moved to the chosen tab.
  tabCircle: {
    position: "absolute",
    top: -14,
    left: 0,
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: T.primary,
    borderWidth: 4,
    borderColor: T.surface,
  },
  tabIcon: { fontSize: 20, color: T.muted },
  tabLabel: { fontSize: 11, color: T.muted, fontWeight: "600" },
  sheetWrap: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  // On tablets the sheet stays the width of the content, not the whole screen.
  sheet: {
    width: "100%",
    maxWidth: 600,
    alignSelf: "center",
    backgroundColor: T.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 22,
    gap: 12,
  },
  sheetTitle: { fontSize: 22, fontWeight: "800", color: T.ink },
  pinRow: { flexDirection: "row", gap: 12, alignItems: "center" },
  map: { width: "100%", height: 200, borderRadius: 16, overflow: "hidden" },
  pinIcon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: T.softer },
  sheetHandle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: T.lineStrong },
  sheetAddress: { fontSize: 15, fontWeight: "700", color: T.ink },
  menuWrap: { flex: 1, flexDirection: "row" },
  menuShade: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.38)" },
  menu: { width: "84%", maxWidth: 320, backgroundColor: T.surface, paddingBottom: 30 },
  menuGroup: { flex: 1, color: T.ink, fontSize: 15, fontWeight: "600" },
  menuItem: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44, paddingHorizontal: 12, marginRight: 14, borderRadius: 10 },
  menuText: { color: T.body, fontSize: 14, fontWeight: "500", flexShrink: 1 },
  historyRow: {
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderColor: T.line,
    gap: 7,
  },
  message: {
    backgroundColor: T.warningSoft,
    color: T.danger,
    padding: 17,
    borderRadius: 12,
    lineHeight: 22,
  },
  footer: {
    color: T.faint,
    textAlign: "center",
    fontSize: 9,
    letterSpacing: 2,
    marginVertical: 22,
  },
}));
