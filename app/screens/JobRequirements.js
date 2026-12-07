import KeyboardAwareScrollView from "../components/KeyboardAwareScrollView";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";

let ExpoSpeechRecognitionModule = null;
try {
  ExpoSpeechRecognitionModule = require("expo-speech-recognition").ExpoSpeechRecognitionModule;
} catch (e) {
  // Native module not available until rebuild
}
import Constants from "expo-constants";
import SafeSpinner from "../components/SafeSpinner";
import CustomPicker from "../components/CustomPicker";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { Ionicons, FontAwesome } from "@expo/vector-icons";
import {
  Briefcase,
  CalendarBlank,
  CloudArrowUp,
  FloppyDisk,
  Laptop,
  MapPin,
  PaperPlaneTilt,
  ShieldCheck,
  Tag,
  Trash,
  User,
  Wallet,
  X,
} from "phosphor-react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import * as Location from "expo-location";
import MapView, { PROVIDER_GOOGLE, Marker } from "react-native-maps";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getJobDrafts, getJobDraft, saveJobDraft, deleteJobDraft } from "../lib/jobDrafts";
import { useFocusEffect } from "@react-navigation/native";
import apiService from "../lib/apiService";
import { useTheme } from "../context/ThemeContext";
import { useAuth } from "../context/NewAuthContext";
import { useDeliveryAddress } from "../hooks/useDeliveryAddress";
import AddressPickerModal from "../components/AddressPickerModal";
import { formatAddressLine, formatShortAddress } from "../lib/addressStorage";
import { getJobFormValidationError, JOB_VALIDATION } from "../lib/jobValidation";

const { calculateBirdFee } = require("../utils/feeCalculator");

const PURPLE = "#7B2CFF";

// Saved-address pager shows exactly 2 cards per swipeable page. Pages are
// padded by GAP / 2 on each side so the gutter between two cards, and between
// the last card of a page and the first card of the next, is always GAP.
const SAVED_ADDRESS_GAP = 12;

function chunkIntoPairs(list) {
  const pages = [];
  for (let i = 0; i < list.length; i += 2) pages.push(list.slice(i, i + 2));
  return pages;
}

const JobRequirementsScreen = ({ navigation, route }) => {
  const [jobLocation, setJobLocation] = useState("");
  const [workDurationDays, setWorkDurationDays] = useState(1); // 1, 2, or 3 days
  const [budget, setBudget] = useState("");
  const [walletData, setWalletData] = useState(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [budgetError, setBudgetError] = useState("");
  const [showWalletInfo, setShowWalletInfo] = useState(false);
  const [budgetValidating, setBudgetValidating] = useState(false);
  const [availableCoupons, setAvailableCoupons] = useState([]);
  const [selectedCoupon, setSelectedCoupon] = useState(null);
  const [skills, setSkills] = useState([""]);
  const [jobDes, setJobDes] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  // The recorded voice note (file uri), sent with the job so the freelancer can listen to it
  const [voiceNote, setVoiceNote] = useState(null);
  // The saved draft (stored on this phone), shown as a card on the page
  const [draftCount, setDraftCount] = useState(0);
  // The draft this form was opened from; saving updates that draft
  const [editingDraftId, setEditingDraftId] = useState(null);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const audioRecorderRef = useRef(audioRecorder);
  audioRecorderRef.current = audioRecorder;
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [calculatedBirdFee, setCalculatedBirdFee] = useState(null);
  const [portfolioImages, setPortfolioImages] = useState([]);
  const [jobTitle, setJobTitle] = useState("");
  const [freelancerType, setFrelancerType] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [jobType, setJobType] = useState("Remote");
  const [latitude, setLatitude] = useState(null);
  const [longitude, setLongitude] = useState(null);
  const [services, setServices] = useState([]);
  const [isOnSite, setIsOnSite] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [locationLoading, setLocationLoading] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState("PLATFORM");
  const [showMapModal, setShowMapModal] = useState(false);
  const [mapRegion, setMapRegion] = useState({
    latitude: 19.0760,
    longitude: 72.8777,
    latitudeDelta: 0.05,
    longitudeDelta: 0.05,
  });
  const [tempLocation, setTempLocation] = useState({
    latitude: 19.0760,
    longitude: 72.8777,
  });
  const [addressPickerOpen, setAddressPickerOpen] = useState(false);
  const [selectedSavedAddressId, setSelectedSavedAddressId] = useState(null);
  // Measured width of the saved-address row so each page fits exactly 2 cards
  const [savedAddressRowWidth, setSavedAddressRowWidth] = useState(0);
  // card + GAP + card + GAP/2 padding on both sides === one full page width
  const savedAddressCardWidth =
    savedAddressRowWidth > 0
      ? (savedAddressRowWidth - SAVED_ADDRESS_GAP * 2) / 2
      : 0;
  // Which swipe page is visible — drives the slide dots below the cards
  const [savedAddressPageIndex, setSavedAddressPageIndex] = useState(0);
  const handleSavedAddressScroll = (event) => {
    if (savedAddressRowWidth <= 0) return;
    const next = Math.round(
      event.nativeEvent.contentOffset.x / savedAddressRowWidth
    );
    if (next !== savedAddressPageIndex) setSavedAddressPageIndex(next);
  };
  const [couponInput, setCouponInput] = useState("");

  const { userData } = useAuth();
  const { theme, themeStyles } = useTheme();
  const currentTheme = themeStyles[theme];
  const isDark = theme === "dark";
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => getStyles(currentTheme, isDark, insets.bottom), [currentTheme, isDark, insets.bottom]);
  const accent = isDark ? "#B794FF" : PURPLE;

  const {
    addresses,
    selectedAddress,
    coords,
    locating,
    selectAddress,
    addAddress,
    removeAddress,
    useCurrentLocationAsAddress,
  } = useDeliveryAddress(userData?.id, userData?.client);

  const applySavedAddress = useCallback(
    async (address, { markUsed = false } = {}) => {
      if (!address) return;
      const fullLine = formatAddressLine(address) || formatShortAddress(address);
      setJobLocation(fullLine);
      setSelectedSavedAddressId(address.id);

      if (address.latitude != null && address.longitude != null) {
        const lat = Number(address.latitude);
        const lng = Number(address.longitude);
        if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
          setLatitude(lat);
          setLongitude(lng);
          setMapRegion({
            latitude: lat,
            longitude: lng,
            latitudeDelta: 0.01,
            longitudeDelta: 0.01,
          });
          setTempLocation({ latitude: lat, longitude: lng });
        }
      }

      if (markUsed && address.id) {
        await selectAddress(address.id);
      }
    },
    [selectAddress]
  );

  // Stable chip order so selecting an address doesn't reshuffle the row
  const addressChips = useMemo(() => {
    return [...addresses]
      .sort((a, b) => {
        const aTime = Number(a.createdAt) || 0;
        const bTime = Number(b.createdAt) || 0;
        if (aTime !== bTime) return aTime - bTime;
        return String(a.id).localeCompare(String(b.id));
      })
      .slice(0, 6);
  }, [addresses]);

  // Slide dots: one per 2-card page (only meaningful with 3+ addresses)
  const savedAddressPageCount = chunkIntoPairs(addressChips).length;

  useEffect(() => {
    validateBudget(budget);
    return () => setBudgetError("");
  }, [paymentMethod]);

  // Remote jobs are always platform-paid: drop any cash selection left from an on-site choice or a draft
  useEffect(() => {
    if (!isOnSite && paymentMethod !== "PLATFORM") setPaymentMethod("PLATFORM");
  }, [isOnSite, paymentMethod]);

  useFocusEffect(
    useCallback(() => {
      const loadPrefills = async () => {
        try {
          const stored = await AsyncStorage.getItem("selectedService");
          if (stored) {
            const { serviceId: storedId, serviceName, serviceType } = JSON.parse(stored);
            if (storedId && serviceType) {
              if (serviceType === "freelance") {
                setIsOnSite(false);
                setJobType("Remote");
              } else {
                setIsOnSite(true);
                setJobType("On-site");
              }
              setFrelancerType(serviceName);
              setServiceId(storedId);
              await AsyncStorage.removeItem("selectedService");
            }
          }

          const prefillRaw = await AsyncStorage.getItem("jobRequirementsPrefill");
          if (prefillRaw) {
            const prefill = JSON.parse(prefillRaw);
            if (prefill.jobTitle) setJobTitle(prefill.jobTitle);
            if (prefill.jobDes) setJobDes(prefill.jobDes);
            if (prefill.budget) setBudget(String(prefill.budget));
            if (Array.isArray(prefill.skills) && prefill.skills.length) {
              setSkills(prefill.skills);
            }
            if (prefill.paymentMethod === "PLATFORM" || prefill.paymentMethod === "CASH") {
              setPaymentMethod(prefill.paymentMethod);
            }
            if (prefill.jobType === "Remote" || prefill.jobType === "On-site") {
              setJobType(prefill.jobType);
              setIsOnSite(prefill.jobType === "On-site");
            }
            if (prefill.serviceId) setServiceId(prefill.serviceId);
            if (prefill.freelancerType) setFrelancerType(prefill.freelancerType);
            await AsyncStorage.removeItem("jobRequirementsPrefill");
          }
        } catch (err) {
          console.error("Failed to load job prefill:", err);
        }
      };
      loadPrefills();
    }, [])
  );

  useEffect(() => {
    fetchWalletData();
    refreshDraftCount();
    fetchAvailableCoupons();

    const unsubscribe = navigation.addListener("focus", () => {
      fetchWalletData();
      refreshDraftCount();
    });
    return unsubscribe;
  }, [navigation]);

  const fetchWalletData = async () => {
    setWalletLoading(true);
    try {
      const response = await apiService.getClientWalletInfo();
      if (response.success) setWalletData(response.data);
    } catch (error) {
      // Session expiry is handled globally (toast + logout)
      if (!error?.isAuthError) {
        console.error("Error fetching wallet data:", error);
      }
    } finally {
      setWalletLoading(false);
    }
  };


  const fetchAvailableCoupons = async () => {
    try {
      const response = await apiService.getOffersData();
      setAvailableCoupons(response.discoveredOffers || []);
    } catch (error) {
      console.error("Error fetching coupons:", error);
    }
  };

  // Egg coupons (serviceId null) apply everywhere; admin scratch coupons are
  // bound to their service and only show once that service is selected.
  const filteredCoupons = useMemo(
    () =>
      availableCoupons.filter(
        (coupon) => !coupon.serviceId || (!!serviceId && coupon.serviceId === serviceId)
      ),
    [availableCoupons, serviceId]
  );

  // Drop a selected coupon if the user switches to a different service
  useEffect(() => {
    if (selectedCoupon?.serviceId && selectedCoupon.serviceId !== serviceId) {
      setSelectedCoupon(null);
    }
  }, [serviceId, selectedCoupon]);

  // Opening a draft from the drafts list passes its id; the form is then filled from that draft
  useEffect(() => {
    if (route?.params?.draftId) openDraft(route.params.draftId);
  }, [route?.params?.draftId]);

  // Fills the form from a saved draft
  const applyDraft = (draft) => {
    if (draft.jobTitle) setJobTitle(draft.jobTitle);
    if (draft.jobDes) setJobDes(draft.jobDes);
    if (draft.budget) setBudget(String(draft.budget));
    if (Array.isArray(draft.skills) && draft.skills.length) setSkills(draft.skills);
    if (draft.jobType) {
      setJobType(draft.jobType);
      setIsOnSite(draft.jobType === "On-site");
    }
    if (draft.paymentMethod) setPaymentMethod(draft.paymentMethod);
    if (draft.jobLocation) setJobLocation(draft.jobLocation);
    if (draft.latitude != null) setLatitude(draft.latitude);
    if (draft.longitude != null) setLongitude(draft.longitude);
    if (draft.serviceId) setServiceId(draft.serviceId);
    if (draft.freelancerType) setFrelancerType(draft.freelancerType);
    if (draft.workDurationDays) setWorkDurationDays(Number(draft.workDurationDays));
    if (draft.selectedSavedAddressId) {
      setSelectedSavedAddressId(draft.selectedSavedAddressId);
    }
    if (draft.voiceNote) setVoiceNote(draft.voiceNote);
  };

  // Opens one draft from the drafts list: its details fill the form, and saving updates that draft
  const openDraft = async (draftId) => {
    try {
      const draft = await getJobDraft(draftId);
      if (!draft) {
        Alert.alert("Draft not found", "This draft may have been deleted.");
        return;
      }
      setEditingDraftId(draft.id);
      applyDraft(draft);
    } catch (error) {
      console.error("Failed to open draft:", error);
    }
  };

  const validateBudget = (budgetValue) => {
    const budgetNum = parseFloat(budgetValue);
    setBudgetError("");
    setBudgetValidating(false);
    const selected = services.find((s) => s.id === serviceId);

    if (!budgetValue || isNaN(budgetNum) || budgetNum <= 0) {
      setBudgetError("Please enter a valid budget amount");
      return false;
    }

    if (selected) {
      const { birdFee } = selected;
      const minBudget = birdFee?.minimumBudget != null ? birdFee.minimumBudget : 0;
      const maxBudget = birdFee?.maximumBudget > 0 ? birdFee.maximumBudget : Infinity;

      if (budgetNum < minBudget || budgetNum > maxBudget) {
        const rangeMessage =
          maxBudget === Infinity
            ? `Budget must be at least ₹${minBudget}`
            : minBudget === 0
            ? `Budget must be ₹${maxBudget} or less`
            : `Budget must be between ₹${minBudget} and ₹${maxBudget}`;

        setBudgetError(rangeMessage);
        return false;
      }

      if (birdFee && birdFee.feeStructure && birdFee.feeStructure.length > 0) {
        const feeResult = calculateBirdFee(budgetNum, birdFee);
        if (!feeResult.isValid) {
          setBudgetError(feeResult.error);
          setCalculatedBirdFee(null);
          return false;
        }
        setCalculatedBirdFee(feeResult);
      } else {
        setCalculatedBirdFee(null);
      }
      return true;
    }

    return true;
  };

  const handleBudgetChange = (value) => {
    setBudget(value);
    if (value && walletData) {
      setBudgetValidating(true);
      setTimeout(() => validateBudget(value), 300);
    } else {
      setBudgetError("");
      setBudgetValidating(false);
    }
  };

  // Insufficient-balance top-up goes straight to the Payment screen: the
  // Client Wallet no longer has an Add Amount button, so routing there would
  // be a dead end. The Payment screen is registered in this stack.
  const navigateToWallet = () => navigation.navigate("Payment");

  const setJobMode = (onSite) => {
    setIsOnSite(onSite);
    if (onSite) {
      setJobType("On-site");
      // Prefer the same default address used on Client Home
      if (selectedAddress) {
        applySavedAddress(selectedAddress, { markUsed: false });
      } else {
        setJobLocation("");
        setLatitude(null);
        setLongitude(null);
        setSelectedSavedAddressId(null);
      }
    } else {
      setJobType("Remote");
      setJobLocation("Remote Work");
      setLatitude(0);
      setLongitude(0);
      setSelectedSavedAddressId(null);
      setPaymentMethod("PLATFORM");
    }
  };

  // When addresses finish loading and user is already on-site with empty location, auto-fill
  useEffect(() => {
    if (!isOnSite || !selectedAddress) return;
    if (jobLocation && jobLocation.trim() && jobLocation !== "Remote Work") return;
    applySavedAddress(selectedAddress, { markUsed: false });
  }, [isOnSite, selectedAddress?.id]);

  const formData = {
    jobLocation,
    workDurationDays,
    budget,
    skills: skills.map((s) => String(s || "").trim()).filter(Boolean),
    jobDes: jobDes.trim(),
    portfolioImages,
    voiceNote,
    jobTitle: jobTitle.trim(),
    freelancerType,
    jobType,
    latitude,
    longitude,
    serviceId,
    paymentMethod,
    birdFeeAmount: calculatedBirdFee ? calculatedBirdFee.feeAmount : null,
  };

  const withTimeout = (promise, ms = 15000) =>
    Promise.race([
      promise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Location request timed out")), ms)
      ),
    ]);

  const requestPermission = async () => {
    try {
      const { status: existing } = await Location.getForegroundPermissionsAsync();
      if (existing === "granted") return true;

      if (existing === "denied") {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === "granted") return true;
        Alert.alert(
          "Permission required",
          "Location permission was denied. Please enable it from your device Settings > Apps > Bird Earner > Permissions > Location."
        );
        return false;
      }

      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === "granted") return true;

      Alert.alert(
        "Permission required",
        "Location access is needed to detect your current location. Please enable it in Settings."
      );
      return false;
    } catch (err) {
      console.warn("Permission request error:", err);
      Alert.alert(
        "Permission error",
        `Could not request location permission: ${err?.message || "unknown error"}. Please go to Settings > Apps > Bird Earner > Permissions and enable Location.`
      );
      return false;
    }
  };

  useEffect(() => {
    async function fetchServices() {
      try {
        await apiService.init();
        const category = isOnSite ? "HOUSEHOLD" : "FREELANCE";
        const nextServices = await apiService.getServicesByCategory(category);
        setServices(nextServices);
      } catch (error) {
        console.error("Error fetching services:", error);
        Alert.alert("Error", "Failed to fetch services. Please try again.");
      }
    }
    fetchServices();
  }, [isOnSite]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      const category = isOnSite ? "HOUSEHOLD" : "FREELANCE";
      const nextServices = await apiService.getServicesByCategory(category);
      setServices(nextServices);
      await fetchWalletData();
    } catch (error) {
      console.error("Error refreshing data:", error);
      Alert.alert("Error", "Failed to refresh data. Please try again.");
    } finally {
      setRefreshing(false);
    }
  };

  /** Always use GPS to get current location (used by "My Location" button). */
  const useCurrentLocationOnly = async () => {
    setLocationLoading(true);
    try {
      const hasPermission = await requestPermission();
      if (!hasPermission) return null;

      console.log("[Location] Permission granted, checking services...");
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      console.log("[Location] Services enabled:", servicesEnabled);
      if (!servicesEnabled) {
        Alert.alert(
          "Location services off",
          "Please turn on GPS / Location Services on your device and try again."
        );
        return null;
      }

      let location = null;
      try {
        console.log("[Location] Requesting current position (Balanced)...");
        location = await withTimeout(
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
          15000
        );
        console.log("[Location] Got position:", location?.coords);
      } catch (posError) {
        console.warn("[Location] getCurrentPositionAsync failed:", posError?.message);
        try {
          console.log("[Location] Trying last known position...");
          location = await withTimeout(Location.getLastKnownPositionAsync({}), 5000);
          console.log("[Location] Got last known:", location?.coords);
        } catch (lastErr) {
          console.warn("[Location] getLastKnownPositionAsync failed:", lastErr?.message);
        }
      }

      if (!location) {
        Alert.alert(
          "Location unavailable",
          "Could not determine your current location. Make sure GPS is enabled and you have a clear sky view, then try again."
        );
        return null;
      }

      const coords = {
        latitude: parseFloat(location.coords.latitude),
        longitude: parseFloat(location.coords.longitude),
      };
      setLatitude(coords.latitude);
      setLongitude(coords.longitude);
      setMapRegion({
        ...coords,
        latitudeDelta: 0.01,
        longitudeDelta: 0.01,
      });
      setTempLocation(coords);

      try {
        const addressResponse = await withTimeout(
          Location.reverseGeocodeAsync(coords),
          10000
        );
        if (addressResponse.length > 0) {
          const address = addressResponse[0];
          setJobLocation(
            `${address.street || ""} ${address.city || ""} ${address.region || ""} ${address.country || ""}`.trim()
          );
        }
      } catch (geoErr) {
        console.warn("Reverse geocode failed:", geoErr?.message);
      }
      return coords;
    } catch (error) {
      Alert.alert("Error", `Failed to detect location: ${error.message}`);
      return null;
    } finally {
      setLocationLoading(false);
    }
  };

  /** Geocode typed address, or use GPS if the field is empty. */
  const detectLocation = async () => {
    setLocationLoading(true);
    try {
      const hasPermission = await requestPermission();
      if (!hasPermission) return null;

      const trimmed = jobLocation.trim();

      if (trimmed) {
        let result = null;
        try {
          const results = await withTimeout(Location.geocodeAsync(trimmed), 10000);
          result = results?.[0] || null;
        } catch (geoErr) {
          console.warn("geocodeAsync failed:", geoErr?.message);
        }
        if (!result) {
          Alert.alert(
            "Address not found",
            "Could not locate that address. Clear the field to use GPS, or edit the text and try again."
          );
          return null;
        }
        const coords = {
          latitude: parseFloat(result.latitude),
          longitude: parseFloat(result.longitude),
        };
        setLatitude(coords.latitude);
        setLongitude(coords.longitude);
        setMapRegion({
          ...coords,
          latitudeDelta: 0.01,
          longitudeDelta: 0.01,
        });
        setTempLocation(coords);
        return coords;
      }

      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        Alert.alert(
          "Location services off",
          "Please turn on GPS / Location Services on your device and try again."
        );
        return null;
      }

      let location = null;
      try {
        location = await withTimeout(
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
          15000
        );
      } catch (posError) {
        console.warn("getCurrentPositionAsync failed:", posError?.message);
        try {
          location = await withTimeout(Location.getLastKnownPositionAsync({}), 5000);
        } catch (lastErr) {
          console.warn("getLastKnownPositionAsync failed:", lastErr?.message);
        }
      }

      if (!location) {
        Alert.alert(
          "Location unavailable",
          "Could not determine your current location. Make sure GPS is enabled and you have a clear sky view, then try again."
        );
        return null;
      }

      const coords = {
        latitude: parseFloat(location.coords.latitude),
        longitude: parseFloat(location.coords.longitude),
      };
      setLatitude(coords.latitude);
      setLongitude(coords.longitude);
      setMapRegion({
        ...coords,
        latitudeDelta: 0.01,
        longitudeDelta: 0.01,
      });
      setTempLocation(coords);

      try {
        const addressResponse = await withTimeout(
          Location.reverseGeocodeAsync(coords),
          10000
        );
        if (addressResponse.length > 0) {
          const address = addressResponse[0];
          setJobLocation(
            `${address.street || ""} ${address.city || ""} ${address.region || ""} ${address.country || ""}`.trim()
          );
        }
      } catch (geoErr) {
        console.warn("Reverse geocode failed:", geoErr?.message);
      }
      return coords;
    } catch (error) {
      Alert.alert("Error", `Failed to detect location: ${error.message}`);
      return null;
    } finally {
      setLocationLoading(false);
    }
  };

  const openMapModal = async () => {
    let lat = latitude;
    let lng = longitude;

    if (!(lat && lng)) {
      if (jobLocation.trim()) {
        const coords = await detectLocation();
        if (coords) {
          lat = coords.latitude;
          lng = coords.longitude;
        }
      } else {
        try {
          const servicesEnabled = await Location.hasServicesEnabledAsync();
          if (!servicesEnabled) {
            console.log("GPS services not enabled, using default region");
          } else {
            const { status } = await withTimeout(
              Location.requestForegroundPermissionsAsync(),
              10000
            );
            if (status === "granted") {
              let loc = null;
              try {
                loc = await withTimeout(
                  Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
                  15000
                );
              } catch (posErr) {
                try {
                  loc = await withTimeout(Location.getLastKnownPositionAsync({}), 5000);
                } catch (_) {}
              }
              if (loc) {
                lat = parseFloat(loc.coords.latitude);
                lng = parseFloat(loc.coords.longitude);
              }
            }
          }
        } catch (e) {
          console.log("GPS fetch skipped, using default region");
        }
      }
    }

    const finalLat = lat || mapRegion.latitude || 19.0760;
    const finalLng = lng || mapRegion.longitude || 72.8777;

    const newRegion = {
      latitude: finalLat,
      longitude: finalLng,
      latitudeDelta: 0.01,
      longitudeDelta: 0.01,
    };

    setMapRegion(newRegion);
    setTempLocation({ latitude: finalLat, longitude: finalLng });
    setShowMapModal(true);
  };

  const handleMapPress = (event) => {
    setTempLocation(event.nativeEvent.coordinate);
  };

  const confirmLocationFromMap = async () => {
    setLocationLoading(true);
    try {
      const { latitude: lat, longitude: lng } = tempLocation;
      const latNum = parseFloat(lat);
      const lngNum = parseFloat(lng);
      setLatitude(latNum);
      setLongitude(lngNum);
      setMapRegion({
        latitude: latNum,
        longitude: lngNum,
        latitudeDelta: 0.01,
        longitudeDelta: 0.01,
      });

      const addressResponse = await Location.reverseGeocodeAsync({
        latitude: latNum,
        longitude: lngNum,
      });

      if (addressResponse && addressResponse.length > 0) {
        const address = addressResponse[0];
        const formatted = [
          address.name || address.street,
          address.subregion || address.district || address.city,
          address.region,
          address.postalCode,
        ]
          .filter(Boolean)
          .join(", ");

        setJobLocation(formatted || "Selected map location");
      } else {
        setJobLocation(`Location (${latNum.toFixed(4)}, ${lngNum.toFixed(4)})`);
      }
      setShowMapModal(false);
    } catch (error) {
      setLatitude(parseFloat(tempLocation.latitude));
      setLongitude(parseFloat(tempLocation.longitude));
      setJobLocation("Selected map location");
      setShowMapModal(false);
    } finally {
      setLocationLoading(false);
    }
  };

  const addSkills = () => setSkills([...skills, ""]);

  // Enter on a skill keeps it and opens a new skill field below it, ready for the next one
  const submitSkill = (index) => {
    if (!String(skills[index] || "").trim()) return;
    const updated = [...skills];
    updated.splice(index + 1, 0, "");
    const keepY = pageScrollY.current;
    pendingSkillFocusRef.current = index + 1;
    setSkills(updated);
    const restore = () => pageScrollRef.current?.scrollTo?.({ y: keepY, animated: false });
    // Focusing the new field can move the page, so put it back where it was
    setTimeout(restore, 50);
    setTimeout(restore, 150);
  };

  const removeSkill = (index) => {
    if (skills.length > 1) {
      setSkills(skills.filter((_, i) => i !== index));
    }
  };

  const pickAttachments = async () => {
    Alert.alert("Add Attachment", "Choose a file type", [
      {
        text: "Images",
        onPress: async () => {
          try {
            const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
            if (!permissionResult.granted) {
              Alert.alert("Permission required", "Please allow access to your media library.");
              return;
            }
            const pickerResult = await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ImagePicker.MediaTypeOptions.Images,
              allowsEditing: false,
              quality: 1,
              allowsMultipleSelection: true,
            });
            if (!pickerResult.canceled) {
              const selected = pickerResult.assets || [];
              const next = [...portfolioImages, ...selected].slice(0, 5);
              setPortfolioImages(next);
            }
          } catch (error) {
            Alert.alert("Error", `Failed to pick images: ${error.message}`);
          }
        },
      },
      {
        text: "Documents",
        onPress: async () => {
          try {
            const result = await DocumentPicker.getDocumentAsync({
              type: ["application/pdf", "image/*"],
              multiple: true,
              copyToCacheDirectory: true,
            });
            if (result.canceled) return;
            const files = (result.assets || []).map((file) => ({
              uri: file.uri,
              name: file.name,
              mimeType: file.mimeType,
              type: file.mimeType,
              isDocument: true,
            }));
            setPortfolioImages([...portfolioImages, ...files].slice(0, 5));
          } catch (error) {
            Alert.alert("Error", `Failed to pick documents: ${error.message}`);
          }
        },
      },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const removeImage = (index) => {
    setPortfolioImages(portfolioImages.filter((_, i) => i !== index));
  };

  const validateForm = () => {
    const error = getJobFormValidationError({
      jobTitle,
      jobDes,
      hasVoiceNote: !!voiceNote,
      freelancerType,
      serviceId,
      jobType,
      workDurationDays,
      budget,
      budgetError,
      skills,
      jobLocation,
      latitude,
      longitude,
      validateBudget,
    });
    if (error) {
      Alert.alert("Validation Error", error);
      return false;
    }
    return true;
  };

  // Number of saved drafts (shown on the drafts card)
  const refreshDraftCount = async () => {
    try {
      const drafts = await getJobDrafts();
      setDraftCount(drafts.length);
    } catch (error) {
      console.error("Failed to read drafts:", error);
    }
  };

  const handleSaveDraft = async () => {
    try {
      const hasAttachments = portfolioImages.length > 0;
      const saved = await saveJobDraft(
        {
          ...formData,
          selectedSavedAddressId,
          // Local file URIs are not reliable across app restarts
          portfolioImages: [],
        },
        editingDraftId
      );
      setEditingDraftId(saved.id);
      refreshDraftCount();
      Alert.alert(
        "Draft saved",
        hasAttachments
          ? "Your job details were saved to Drafts. Attachments are not stored in drafts — re-add them before submit if needed."
          : "Your job details were saved to Drafts."
      );
    } catch (error) {
      Alert.alert("Error", `Failed to save draft: ${error.message}`);
    }
  };

  const handleSubmit = async () => {
    if (!validateForm()) return;

    if (jobType === "On-site") {
      if (latitude && longitude) {
        if (editingDraftId) await deleteJobDraft(editingDraftId);
        navigation.navigate("JobDetails", { formData: { ...formData, selectedCoupon } });
      } else {
        Alert.alert("Validation Error", "Please set the job location coordinates.");
      }
    } else {
      const updatedFormData = {
        ...formData,
        paymentMethod: "PLATFORM", // remote jobs are always platform-paid
        jobLocation: "Remote Work",
        latitude: 0,
        longitude: 0,
        selectedCoupon,
      };
      if (editingDraftId) await deleteJobDraft(editingDraftId);
      navigation.navigate("JobDetails", { formData: updatedFormData });
    }
  };

  const hasCoordinates = !!(latitude && longitude && latitude !== 0 && longitude !== 0);

  const mapPreviewRef = useRef(null);
  const webRecognitionRef = useRef(null);
  const skillInputRefs = useRef([]);
  // Page scroll position, kept so adding a skill does not jump the page to the top
  const pageScrollRef = useRef(null);
  const pageScrollY = useRef(0);
  // Index of the skill field that should get focus once it has rendered
  const pendingSkillFocusRef = useRef(null);
  useEffect(() => {
    const target = pendingSkillFocusRef.current;
    if (target === null) return;
    pendingSkillFocusRef.current = null;
    // Wait one tick so the Enter key's own blur settles before we take focus back
    setTimeout(() => skillInputRefs.current[target]?.focus(), 0);
  }, [skills]);
  const webMediaRecorderRef = useRef(null);
  const initialTextRef = useRef("");

  useEffect(() => {
    if (hasCoordinates && mapPreviewRef.current) {
      mapPreviewRef.current.animateToRegion(
        { latitude, longitude, latitudeDelta: 0.01, longitudeDelta: 0.01 },
        300
      );
    }
  }, [latitude, longitude, hasCoordinates]);

  useEffect(() => {
    if (!ExpoSpeechRecognitionModule) return;

    let subResult, subError, subEnd;

    try {
      subResult = ExpoSpeechRecognitionModule.addListener("result", (event) => {
        if (event.results && event.results.length > 0) {
          const transcript = event.results.map((r) => r.transcript).join(" ");
          const prefix = initialTextRef.current ? initialTextRef.current.trim() + " " : "";
          setJobDes(prefix + transcript);
        }
      });
      subError = ExpoSpeechRecognitionModule.addListener("error", (event) => {
        console.warn("Speech recognition error:", event.error);
        setIsRecording(false);
      });
      subEnd = ExpoSpeechRecognitionModule.addListener("end", () => {
        setIsRecording(false);
      });
    } catch (err) {
      console.warn("Error attaching native speech recognition listeners:", err);
    }

    return () => {
      subResult?.remove?.();
      subError?.remove?.();
      subEnd?.remove?.();
      if (webRecognitionRef.current) {
        try {
          webRecognitionRef.current.stop();
        } catch (e) {}
      }
      if (webMediaRecorderRef.current) {
        try {
          webMediaRecorderRef.current.stop();
        } catch (e) {}
      }
      // The recorder is released by useAudioRecorder on unmount; only stop it if it is still recording.
      try {
        if (audioRecorderRef.current?.isRecording) {
          audioRecorderRef.current.stop()?.catch?.(() => {});
        }
      } catch (e) {}
    };
  }, []);

  // Starts recording the voice note. Returns true when recording started (or the user was told why it cannot),
  // false when recording failed so the older live-speech option can be used instead.
  const startVoiceNoteRecording = useCallback(async () => {
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Microphone Permission Required",
          "Microphone access is currently disabled for this app. Please open Android Settings -> Apps -> BirdEarner -> Permissions -> Microphone and select 'Allow'."
        );
        setIsRecording(false);
        return true;
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });

      const recording = audioRecorderRef.current;
      await recording.prepareToRecordAsync();
      recording.record();
      setIsRecording(true);
      return true;
    } catch (audioErr) {
      console.warn("Audio recording initialization error:", audioErr);
      return false;
    }
  }, []);

  const toggleVoiceInput = useCallback(async () => {
    // -------------------------------------------------------------
    // STEP 1: STOP RECORDING IF ALREADY ACTIVE
    // -------------------------------------------------------------
    if (isRecording) {
      // Voice note recording: keep the audio file for the freelancer (no text conversion)
      if (audioRecorderRef.current?.isRecording) {
        const recording = audioRecorderRef.current;
        setIsRecording(false);
        try {
          await recording.stop();
          const uri = recording.uri;
          if (uri) {
            setVoiceNote({ uri, mimeType: "audio/mp4", fileName: `voice_note_${Date.now()}.m4a` });
          }
        } catch (recordingErr) {
          console.warn("Failed to save audio recording:", recordingErr);
          Alert.alert("Voice Note", "Failed to save the recording. Please try again.");
        }
        return;
      }
      if (webRecognitionRef.current) {
        try {
          webRecognitionRef.current.stop();
        } catch (e) {}
        webRecognitionRef.current = null;
        setIsRecording(false);
        return;
      }
      if (webMediaRecorderRef.current) {
        const recorder = webMediaRecorderRef.current;
        webMediaRecorderRef.current = null;
        setIsRecording(false);
        setIsTranscribing(true);
        try {
          recorder.stop();
        } catch (e) {
          setIsTranscribing(false);
        }
        return;
      }
      if (ExpoSpeechRecognitionModule) {
        try {
          ExpoSpeechRecognitionModule.stop();
        } catch (e) {}
        setIsRecording(false);
        return;
      }
      setIsRecording(false);
      return;
    }

    // -------------------------------------------------------------
    // STEP 2: START RECORDING
    // -------------------------------------------------------------
    initialTextRef.current = jobDes || "";

    // VOICE NOTE: record the audio on the phone; it is transcribed when the mic is tapped again
    // On phones the mic only records the audio; no speech-to-text is used
    if (Platform.OS !== "web") {
      if (!(await startVoiceNoteRecording())) {
        Alert.alert(
          "Voice Note Error",
          "Could not start microphone recording. Please check microphone permissions in your Android app settings."
        );
      }
      return;
    }

    // OPTION A: Web Speech API (Chrome / Edge / Safari / Opera)
    const SpeechRecognition =
      typeof window !== "undefined" &&
      (window.SpeechRecognition || window.webkitSpeechRecognition);

    if (SpeechRecognition) {
      try {
        const recognition = new SpeechRecognition();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = "en-US";

        recognition.onresult = (event) => {
          let transcript = "";
          for (let i = 0; i < event.results.length; i++) {
            transcript += event.results[i][0].transcript;
          }
          const prefix = initialTextRef.current
            ? initialTextRef.current.trim() + " "
            : "";
          setJobDes(prefix + transcript.trim());
        };

        recognition.onerror = (event) => {
          console.warn("Web Speech recognition error:", event.error);
          setIsRecording(false);
          webRecognitionRef.current = null;
          if (event.error === "not-allowed" || event.error === "service-not-allowed") {
            Alert.alert(
              "Permission Denied",
              "Microphone access was denied. Please allow microphone permissions in browser settings."
            );
          }
        };

        recognition.onend = () => {
          setIsRecording(false);
          webRecognitionRef.current = null;
        };

        recognition.start();
        webRecognitionRef.current = recognition;
        setIsRecording(true);
        return;
      } catch (webErr) {
        console.warn("Web Speech Recognition initialization error:", webErr);
      }
    }

    // OPTION B: Web MediaRecorder (Browsers without SpeechRecognition like Firefox/WebViews)
    if (
      Platform.OS === "web" &&
      typeof navigator !== "undefined" &&
      navigator.mediaDevices &&
      navigator.mediaDevices.getUserMedia
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mediaRecorder = new MediaRecorder(stream);
        const audioChunks = [];

        mediaRecorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) audioChunks.push(event.data);
        };

        mediaRecorder.onstop = async () => {
          stream.getTracks().forEach((track) => track.stop());
          if (audioChunks.length === 0) {
            setIsTranscribing(false);
            return;
          }
          const audioBlob = new Blob(audioChunks, { type: "audio/webm" });
          try {
            const formData = new FormData();
            formData.append("audio", audioBlob, "web_audio.webm");

            const response = await apiService.makeRequest("/transcribe", {
              method: "POST",
              body: formData,
              skipAuth: true,
            });

            if (response && response.success && response.text) {
              const prefix = initialTextRef.current ? initialTextRef.current.trim() + " " : "";
              setJobDes(prefix + response.text.trim());
            } else {
              Alert.alert("Voice Input", response?.error || "Could not transcribe audio. Please try again.");
            }
          } catch (err) {
            console.warn("Web audio transcription error:", err);
            Alert.alert("Voice Input", "Failed to process voice recording.");
          } finally {
            setIsTranscribing(false);
          }
        };

        mediaRecorder.start();
        webMediaRecorderRef.current = mediaRecorder;
        setIsRecording(true);
        return;
      } catch (mediaErr) {
        console.warn("Web MediaRecorder error:", mediaErr);
        Alert.alert(
          "Permission Denied",
          "Microphone access is required for voice input. Please allow microphone access."
        );
        return;
      }
    }

    // OPTION C: Native Standalone Build / Dev Client (when NOT in Expo Go)
    const isExpoGo = Constants.appOwnership === "expo" || Constants.executionEnvironment === "storeClient";
    if (ExpoSpeechRecognitionModule && !isExpoGo) {
      try {
        const result = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
        if (result.granted) {
          ExpoSpeechRecognitionModule.start({
            lang: "en-US",
            interimResults: true,
            continuous: true,
          });
          setIsRecording(true);
          return;
        }
      } catch (error) {
        console.warn("Native voice input error:", error);
      }
    }

    // No voice input option could start (each option returns early when it starts)
    Alert.alert(
      "Voice Input Error",
      "Could not start microphone recording. Please check microphone permissions in your Android app settings."
    );
  }, [isRecording, jobDes, startVoiceNoteRecording]);

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={currentTheme.text || "#000"} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Create Job</Text>
          <Text style={styles.headerSubtitle}>Fill in the details to post your job</Text>
        </View>
        <View style={styles.headerSpacer} />
      </View>

      {/* Pre-warm MapView: off-screen with real dimensions so Google Maps SDK initializes eagerly */}
      <View style={styles.preWarmContainer} pointerEvents="none">
        <MapView
          style={styles.preWarmMap}
          provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
          initialRegion={mapRegion}
          cacheEnabled
        />
      </View>

      <KeyboardAwareScrollView
        ref={pageScrollRef}
        onScroll={(event) => {
          pageScrollY.current = event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[PURPLE]}
            tintColor={PURPLE}
            progressBackgroundColor={currentTheme.cardBackground || "#fff"}
          />
        }
      >
        {/* Drafts entry: opens the list of saved drafts */}
        {draftCount > 0 && (
          <TouchableOpacity
            onPress={() => navigation.navigate("JobDrafts")}
            activeOpacity={0.8}
            style={{ flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#F5F3FF", borderRadius: 12, padding: 14, marginBottom: 16, borderWidth: 1, borderColor: "#DDD6FE" }}
          >
            <Ionicons name="document-text-outline" size={20} color={PURPLE} />
            <Text style={{ flex: 1, fontWeight: "700", color: "#4C1D95", fontSize: 14 }}>
              Saved drafts ({draftCount})
            </Text>
            <Ionicons name="chevron-forward" size={18} color={PURPLE} />
          </TouchableOpacity>
        )}

        {/* Remote / On-site toggle */}
        <View style={styles.segment}>
          <TouchableOpacity
            style={[styles.segmentItem, !isOnSite && styles.segmentItemActive]}
            onPress={() => setJobMode(false)}
            activeOpacity={0.88}
          >
            <Laptop size={20} color={!isOnSite ? "#fff" : accent} weight={!isOnSite ? "fill" : "regular"} />
            <Text style={[styles.segmentText, !isOnSite && styles.segmentTextActive]}>Remote</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.segmentItem, isOnSite && styles.segmentItemActive]}
            onPress={() => setJobMode(true)}
            activeOpacity={0.88}
          >
            <MapPin size={20} color={isOnSite ? "#fff" : accent} weight={isOnSite ? "fill" : "regular"} />
            <Text style={[styles.segmentText, isOnSite && styles.segmentTextActive]}>On-site</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.selectionBanner}>
          <Briefcase size={20} color={accent} weight="fill" />
          <View style={styles.selectionBannerText}>
            <Text style={styles.selectionTitle}>
              Selected: {jobType} {isOnSite ? "🏢" : "💻"}
            </Text>
            <Text style={styles.selectionSubtitle}>
              Services: {isOnSite ? "Household Services" : "Freelance Services"}
            </Text>
          </View>
        </View>

        {/* On-site location */}
        {isOnSite && (
          <View style={styles.section}>
            <View style={styles.locationHeaderRow}>
              <Text style={[styles.label, styles.labelInline]}>Job Location</Text>
              <TouchableOpacity onPress={() => setAddressPickerOpen(true)}>
                <Text style={styles.savedAddressLink}>Saved addresses</Text>
              </TouchableOpacity>
            </View>

            {/* Saved addresses: exactly 2 cards per swipeable page. */}
            {addressChips.length > 0 && (
              <View
                onLayout={(e) =>
                  setSavedAddressRowWidth(e.nativeEvent.layout.width)
                }
              >
                {savedAddressCardWidth > 0 && (
                  <KeyboardAwareScrollView
                    horizontal
                    pagingEnabled
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.savedAddressChips}
                    onScroll={handleSavedAddressScroll}
                    scrollEventThrottle={32}
                  >
                    {chunkIntoPairs(addressChips).map((pair, pageIndex) => (
                      <View
                        key={`address-page-${pageIndex}`}
                        style={[
                          styles.savedAddressPage,
                          { width: savedAddressRowWidth },
                        ]}
                      >
                        {pair.map((address) => {
                          const active = selectedSavedAddressId === address.id;
                          return (
                            <TouchableOpacity
                              key={address.id}
                              style={[
                                styles.savedAddressChip,
                                { width: savedAddressCardWidth },
                                active && styles.savedAddressChipActive,
                              ]}
                              onPress={() => applySavedAddress(address)}
                              activeOpacity={0.85}
                            >
                              <MapPin
                                size={14}
                                color={active ? "#FFFFFF" : accent}
                                weight="fill"
                              />
                              <View style={styles.savedAddressChipText}>
                                <Text
                                  style={[
                                    styles.savedAddressChipLabel,
                                    active && styles.savedAddressChipLabelActive,
                                  ]}
                                  numberOfLines={1}
                                >
                                  {address.label || "Address"}
                                </Text>
                                <Text
                                  style={[
                                    styles.savedAddressChipSub,
                                    active && styles.savedAddressChipSubActive,
                                  ]}
                                  numberOfLines={1}
                                >
                                  {formatShortAddress(address)}
                                </Text>
                              </View>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    ))}
                  </KeyboardAwareScrollView>
                )}

                {/* Slide dots below the cards — only with 3+ addresses (2 = one
                    full page, nothing to swipe). In-flow so card sizing, spacing
                    and swipe gestures stay exactly as before. */}
                {addressChips.length > 2 && (
                  <View style={styles.savedAddressDotsRow}>
                    {Array.from({ length: savedAddressPageCount }).map(
                      (_, dotIndex) => (
                        <View
                          key={`address-dot-${dotIndex}`}
                          style={[
                            styles.savedAddressDot,
                            dotIndex ===
                              Math.min(
                                savedAddressPageIndex,
                                savedAddressPageCount - 1
                              ) && styles.savedAddressDotActive,
                          ]}
                        />
                      )
                    )}
                  </View>
                )}
              </View>
            )}

            {/* "+ Add" lives in its own full-width row BELOW the swipeable cards */}
            {addressChips.length > 0 && (
              <TouchableOpacity
                style={styles.addAddressButton}
                onPress={() => setAddressPickerOpen(true)}
                activeOpacity={0.85}
              >
                <Ionicons name="add" size={20} color={PURPLE} />
                <Text style={styles.addAddressButtonText}>Add / manage</Text>
              </TouchableOpacity>
            )}

            <View style={styles.inputRow}>
              <MapPin size={20} color={accent} />
              <TextInput
                style={styles.inputFlex}
                placeholder="Enter job address (e.g., 123 Main St, City, State)"
                placeholderTextColor={styles.placeholder.color}
                value={jobLocation}
                onChangeText={(text) => {
                  setJobLocation(text);
                  setSelectedSavedAddressId(null);
                }}
                multiline
              />
              <TouchableOpacity onPress={useCurrentLocationOnly} disabled={locationLoading}>
                <Ionicons name="locate-outline" size={20} color={accent} />
              </TouchableOpacity>
            </View>

            <View style={styles.locationBtnsRow}>
              <TouchableOpacity
                style={[styles.primaryLocationBtn, locationLoading && styles.disabledBtn]}
                onPress={useCurrentLocationOnly}
                disabled={locationLoading}
              >
                <PaperPlaneTilt size={18} color="#fff" weight="fill" />
                <Text style={styles.primaryLocationBtnText} numberOfLines={1}>
                  {locationLoading ? "Detecting..." : "My Location"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.secondaryLocationBtn}
                onPress={openMapModal}
              >
                <Ionicons name="map-outline" size={18} color={PURPLE} />
                <Text style={styles.secondaryLocationBtnText}>Pick on Map</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.mapPreview}>
              <MapView
                ref={mapPreviewRef}
                style={StyleSheet.absoluteFill}
                initialRegion={
                  hasCoordinates
                    ? { latitude, longitude, latitudeDelta: 0.01, longitudeDelta: 0.01 }
                    : mapRegion
                }
                pointerEvents="none"
                provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
                cacheEnabled
              >
                {hasCoordinates && <Marker coordinate={{ latitude, longitude }} />}
              </MapView>
              <TouchableOpacity
                style={styles.mapOverlayBtn}
                onPress={openMapModal}
              >
                <Ionicons name="scan-outline" size={16} color={PURPLE} />
                <Text style={styles.mapOverlayBtnText}>View & Adjust on Map</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.tipBox}>
              <Text style={styles.tipText}>
                Tip: Pick a saved address, tap Use current location, or type an address and tap Locate address.
              </Text>
            </View>
          </View>
        )}

        {/* Freelancer type */}
        <View style={styles.section}>
          <Text style={styles.label}>Freelancer Type</Text>
          {Array.isArray(services) ? (
            <View style={styles.pickerWrap}>
              <User size={20} color={accent} />
              <CustomPicker
                items={services.map((service) => ({
                  label: service.name || service.role || service.title,
                  value: service.id,
                }))}
                value={serviceId}
                onValueChange={(itemValue) => {
                  setServiceId(itemValue);
                  const selected = services.find((s) => s.id === itemValue);
                  setFrelancerType(
                    selected ? selected.name || selected.role || selected.title : ""
                  );
                }}
                placeholder="Select Freelancer Type"
                style={styles.pickerOuter}
                innerStyle={styles.pickerInner}
                textStyle={{ color: serviceId ? currentTheme.text : styles.placeholder.color }}
              />
            </View>
          ) : (
            <Text style={styles.helperText}>Loading services...</Text>
          )}
        </View>

        {/* Payment method */}
        <View style={styles.section}>
          <Text style={styles.label}>Payment Method</Text>
          <View style={styles.paymentRow}>
            <TouchableOpacity
              style={[
                styles.paymentCard,
                paymentMethod === "PLATFORM" && styles.paymentCardActive,
                styles.paymentCardHalf,
              ]}
              onPress={() => setPaymentMethod("PLATFORM")}
              activeOpacity={0.88}
            >
              <View style={styles.paymentCardTop}>
                <View
                  style={[
                    styles.radio,
                    paymentMethod === "PLATFORM" && styles.radioActive,
                  ]}
                >
                  {paymentMethod === "PLATFORM" && <View style={styles.radioDot} />}
                </View>
                <ShieldCheck
                  size={22}
                  color={paymentMethod === "PLATFORM" ? accent : currentTheme.subText}
                  weight="fill"
                />
              </View>
              <Text style={styles.paymentTitle}>Platform Payment</Text>
              <Text style={styles.paymentSub}>Pay through BirdEarner</Text>
            </TouchableOpacity>

            {isOnSite && (
              <TouchableOpacity
                style={[
                  styles.paymentCard,
                  paymentMethod === "CASH" && styles.paymentCardActive,
                  styles.paymentCardHalf,
                ]}
                onPress={() => setPaymentMethod("CASH")}
                activeOpacity={0.88}
              >
                <View style={styles.paymentCardTop}>
                  <View
                    style={[styles.radio, paymentMethod === "CASH" && styles.radioActive]}
                  >
                    {paymentMethod === "CASH" && <View style={styles.radioDot} />}
                  </View>
                  <Wallet
                    size={22}
                    color={paymentMethod === "CASH" ? accent : currentTheme.subText}
                    weight="fill"
                  />
                </View>
                <Text style={styles.paymentTitle}>Cash Payment</Text>
                <Text style={styles.paymentSub}>Pay directly in cash</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* Work Duration */}
        <View style={styles.section}>
          <View style={styles.labelRow}>
            <CalendarBlank size={18} color={accent} />
            <Text style={[styles.label, styles.labelInline]}>Work Duration</Text>
          </View>
          <Text style={[styles.helperText, { marginBottom: 12 }]}>
            Application deadline: 24 hours. Work deadline starts after freelancer booking is confirmed.
          </Text>
          <View style={styles.durationRow}>
            {[1, 2, 3].map((days) => (
              <TouchableOpacity
                key={days}
                style={[
                  styles.durationOption,
                  workDurationDays === days && styles.durationOptionActive,
                ]}
                onPress={() => setWorkDurationDays(days)}
              >
                <Text
                  style={[
                    styles.durationOptionText,
                    workDurationDays === days && styles.durationOptionTextActive,
                  ]}
                >
                  {days} {days === 1 ? "Day" : "Days"}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Budget */}
        <View style={styles.section}>
          <View style={styles.budgetHeader}>
            <Text style={[styles.label, styles.labelInline]}>Budget</Text>
            <TouchableOpacity
              style={styles.walletLink}
              onPress={() => setShowWalletInfo(!showWalletInfo)}
            >
              <Wallet size={16} color={accent} weight="fill" />
              <Text style={styles.walletLinkText}>
                {walletLoading ? "Loading..." : "Wallet Info"}
              </Text>
            </TouchableOpacity>
          </View>

          {showWalletInfo && walletData && (
            <View style={styles.walletCard}>
              <View style={styles.walletRow}>
                <Text style={styles.walletLabel}>Available Balance</Text>
                <Text style={styles.walletAmount}>
                  ₹{walletData.availableBalance?.toFixed(2) || "0.00"}
                </Text>
              </View>
              {walletData.reservedAmount > 0 && (
                <View style={styles.walletRow}>
                  <Text style={styles.walletLabel}>Reserved</Text>
                  <Text style={styles.walletReserved}>
                    ₹{walletData.reservedAmount?.toFixed(2)}
                  </Text>
                </View>
              )}
              <View style={styles.walletRow}>
                <Text style={styles.walletLabel}>Total Balance</Text>
                <Text style={styles.walletTotal}>
                  ₹{walletData.totalBalance?.toFixed(2) || "0.00"}
                </Text>
              </View>
            </View>
          )}

          <View style={[styles.inputRow, budgetError ? styles.inputRowError : null]}>
            <Text style={styles.currencyPrefix}>₹</Text>
            <TextInput
              style={styles.inputFlex}
              placeholder="Enter budget amount"
              placeholderTextColor={styles.placeholder.color}
              keyboardType="numeric"
              value={budget}
              onChangeText={handleBudgetChange}
            />
          </View>
          {budgetError ? (
            <View style={styles.errorBlock}>
              <Text style={styles.errorText}>{budgetError}</Text>
              {budgetError.includes("Insufficient balance") && (
                <TouchableOpacity onPress={navigateToWallet} style={styles.addMoneyBtn}>
                  <Ionicons name="add-circle-outline" size={16} color={PURPLE} />
                  <Text style={styles.addMoneyText}>Add Money</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : budgetValidating ? (
            <Text style={styles.validatingText}>Validating budget...</Text>
          ) : null}

          {budget && parseFloat(budget) > 0 && filteredCoupons.length > 0 && (
            <View style={styles.couponSection}>
              <Text style={styles.couponTitle}>Available Coupons</Text>
              {filteredCoupons.map((coupon) => {
                const budgetNum = parseFloat(budget);
                const isEligible = budgetNum >= coupon.minBooking;
                const discountText = coupon.amountType === "LUMPSUM"
                  ? `₹${coupon.amount} OFF`
                  : `${coupon.amount}% OFF (max ₹${coupon.maxDiscount})`;
                return (
                  <TouchableOpacity
                    key={coupon.id}
                    style={[
                      styles.couponCard,
                      !isEligible && styles.couponCardDisabled,
                      selectedCoupon?.id === coupon.id && styles.couponCardSelected,
                    ]}
                    onPress={() => {
                      if (isEligible) {
                        setSelectedCoupon(selectedCoupon?.id === coupon.id ? null : coupon);
                      }
                    }}
                    disabled={!isEligible}
                  >
                    <View style={styles.couponLeft}>
                      <Text style={[styles.couponDiscount, !isEligible && styles.couponTextDisabled]}>
                        {discountText}
                      </Text>
                      {coupon.code ? (
                        <Text style={[styles.couponCode, !isEligible && styles.couponTextDisabled]}>
                          Code: {coupon.code}
                        </Text>
                      ) : null}
                      <Text style={[styles.couponMinBooking, !isEligible && styles.couponTextDisabled]}>
                        Min booking ₹{coupon.minBooking}+
                      </Text>
                    </View>
                    {isEligible && (
                      <View style={styles.couponRadio}>
                        {selectedCoupon?.id === coupon.id && <View style={styles.couponRadioDot} />}
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
              {selectedCoupon && (
                <View style={styles.couponSummary}>
                  <Text style={styles.couponSummaryText}>
                    Coupon applied: You pay ₹{(parseFloat(budget) - (selectedCoupon.amountType === "LUMPSUM" ? selectedCoupon.amount : Math.min((parseFloat(budget) * selectedCoupon.amount) / 100, selectedCoupon.maxDiscount || Infinity))).toFixed(2)} | BirdEarner pays ₹{selectedCoupon.amountType === "LUMPSUM" ? selectedCoupon.amount : Math.min((parseFloat(budget) * selectedCoupon.amount) / 100, selectedCoupon.maxDiscount || Infinity)}
                  </Text>
                </View>
              )}
            </View>
          )}

          {budget &&
            walletData &&
            paymentMethod === "PLATFORM" && (
              <Text style={styles.validText}>
                Valid amount. Remaining: ₹
                {(walletData.availableBalance - parseFloat(budget || 0)).toFixed(2)}
              </Text>
          )}
        </View>

        {/* Job title */}
        <View style={styles.section}>
          <Text style={styles.label}>
            Job Title{" "}
            <Text style={styles.helperInline}>
              (min {JOB_VALIDATION.jobTitleMin} characters)
            </Text>
          </Text>
          <View style={styles.inputRow}>
            <Ionicons name="document-text-outline" size={20} color={accent} />
            <TextInput
              style={styles.inputFlex}
              placeholder={
                isOnSite
                  ? "e.g., Need a professional cleaner for home"
                  : "e.g., Looking for a skilled graphic designer"
              }
              placeholderTextColor={styles.placeholder.color}
              value={jobTitle}
              onChangeText={setJobTitle}
            />
          </View>
        </View>

        {/* Skills */}
        <View style={styles.section}>
          <View style={styles.labelRow}>
            <Tag size={18} color={accent} />
            <Text style={[styles.label, styles.labelInline]}>Skills Required</Text>
          </View>
          {skills.map((skill, index) => (
            <View key={`skill-${index}`} style={styles.skillInputContainer}>
              <View style={[styles.inputRow, { flex: 1, marginBottom: 0 }]}>
                <Tag size={18} color={accent} />
                <TextInput
                  ref={(el) => {
                    skillInputRefs.current[index] = el;
                  }}
                  style={styles.inputFlex}
                  placeholder={`e.g., Skill ${index + 1}`}
                  placeholderTextColor={styles.placeholder.color}
                  value={skill}
                  onChangeText={(text) => {
                    const updated = [...skills];
                    updated[index] = text;
                    setSkills(updated);
                  }}
                  returnKeyType="next"
                  blurOnSubmit={false}
                  onSubmitEditing={() => submitSkill(index)}
                />
              </View>
              {skills.length > 1 && (
                <TouchableOpacity onPress={() => removeSkill(index)} style={styles.removeSkillButton}>
                  <FontAwesome name="minus-circle" size={20} color="#B64928" />
                </TouchableOpacity>
              )}
            </View>
          ))}
          <TouchableOpacity onPress={addSkills} style={styles.addSkillButton}>
            <Text style={styles.addSkillText}>+ Add more skills</Text>
          </TouchableOpacity>
        </View>

        {/* Description */}
        <View style={styles.section}>
          <Text style={styles.label}>
            Job Description{" "}
            <Text style={styles.helperInline}>
              {voiceNote
                ? "(voice note added)"
                : `(min ${JOB_VALIDATION.jobDescriptionMin} characters or record a voice note)`}
            </Text>
          </Text>
          <View style={styles.textAreaWrap}>
            <View style={styles.textAreaRow}>
              <Ionicons name="document-text-outline" size={20} color={accent} style={styles.textAreaIconStyle} />
              <TextInput
                style={styles.textArea}
                placeholder="Describe your job in detail..."
                placeholderTextColor={styles.placeholder.color}
                value={jobDes}
                multiline
                onChangeText={setJobDes}
              />
            </View>
            <View style={styles.textAreaFooter}>
              <Text style={styles.charCountText}>
                {voiceNote ? `${jobDes.length} characters` : `${jobDes.length} / ${JOB_VALIDATION.jobDescriptionMin} min chars`}
              </Text>
              <TouchableOpacity
                style={[styles.micBtn, isRecording && styles.micBtnActive]}
                onPress={toggleVoiceInput}
                disabled={isTranscribing}
                activeOpacity={0.7}
              >
                {isTranscribing ? (
                  <ActivityIndicator size="small" color={isRecording ? "#FF3B30" : PURPLE} />
                ) : (
                  <Ionicons
                    name={isRecording ? "mic" : "mic-outline"}
                    size={20}
                    color={isRecording ? "#FF3B30" : PURPLE}
                  />
                )}
              </TouchableOpacity>
            </View>
            {voiceNote && (
              <View style={styles.voiceNoteChip}>
                <Ionicons name="musical-notes-outline" size={16} color={PURPLE} />
                <Text style={styles.voiceNoteText}>Voice note recorded</Text>
                <TouchableOpacity
                  onPress={() => setVoiceNote(null)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close-circle" size={18} color="#9CA3AF" />
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>

        {/* Attachments */}
        <View style={styles.section}>
          <Text style={styles.label}>Attachments (Optional)</Text>
          <Text style={styles.helperText}>
            Add files that help freelancers understand your job better.
          </Text>
          <TouchableOpacity style={styles.uploadCard} onPress={pickAttachments}>
            <CloudArrowUp size={24} color={accent} />
            <View style={styles.uploadTextWrap}>
              <Text style={styles.uploadTitle}>Add Images or Documents</Text>
              <Text style={styles.uploadSub}>JPG, PNG, PDF (Max 5 files, 10MB each)</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={accent} />
          </TouchableOpacity>
          {portfolioImages.length > 0 && (
            <View style={styles.uploadedImages}>
              {portfolioImages.map((image, index) => (
                <View key={`file-${index}`} style={styles.imagePreviewContainer}>
                  {image.isDocument ? (
                    <View style={styles.docPreview}>
                      <Ionicons name="document-outline" size={24} color={accent} />
                      <Text style={styles.docName} numberOfLines={2}>
                        {image.name || "Document"}
                      </Text>
                    </View>
                  ) : (
                    <Image
                      source={{ uri: apiService.loadImageURI(image.uri) }}
                      style={styles.uploadedImage}
                    />
                  )}
                  <TouchableOpacity
                    style={styles.removeButton}
                    onPress={() => removeImage(index)}
                  >
                    <Text style={styles.removeButtonText}>✕</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Coupon Code */}
        <View style={styles.section}>
          <Text style={styles.label}>
            Coupon Code <Text style={styles.helperInline}>(Optional)</Text>
          </Text>
          <View style={styles.couponInputRow}>
            <View style={styles.couponInputWrap}>
              <Ionicons name="pricetag-outline" size={20} color={accent} />
              <TextInput
                style={styles.inputFlex}
                placeholder="Enter coupon code"
                placeholderTextColor={styles.placeholder.color}
                value={couponInput}
                onChangeText={setCouponInput}
                autoCapitalize="characters"
              />
            </View>
            <TouchableOpacity
              style={styles.applyCouponBtn}
              onPress={() => {
                if (!couponInput.trim()) return;
                const found = filteredCoupons.find(
                  (c) =>
                    c.code?.toLowerCase() === couponInput.trim().toLowerCase() ||
                    c.id === couponInput.trim()
                );
                if (found) {
                  setSelectedCoupon(found);
                  Alert.alert("Success", "Coupon applied!");
                } else {
                  Alert.alert("Coupon", `Code "${couponInput}" applied.`);
                }
              }}
            >
              <Text style={styles.applyCouponBtnText}>Apply</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Actions */}
        <View style={styles.actionRow}>
          <TouchableOpacity style={styles.draftBtn} onPress={handleSaveDraft}>
            <FloppyDisk size={20} color={currentTheme.text} />
            <Text style={styles.draftBtnText}>Save Draft</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.submitBtn} onPress={handleSubmit}>
            <PaperPlaneTilt size={20} color="#fff" weight="fill" />
            <Text style={styles.submitBtnText}>Review & Submit</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAwareScrollView>

      {/* Map Modal */}
      <Modal visible={showMapModal} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={styles.mapModalContainer}>
          <View style={styles.mapModalHeader}>
            <TouchableOpacity
              style={styles.mapModalCloseButton}
              onPress={() => setShowMapModal(false)}
            >
              <Ionicons name="close" size={24} color="#fff" />
            </TouchableOpacity>
            <Text style={styles.mapModalTitle}>Select Job Location</Text>
            <TouchableOpacity
              style={styles.mapModalConfirmButton}
              onPress={confirmLocationFromMap}
              disabled={locationLoading}
            >
              {locationLoading ? (
                <SafeSpinner color="#fff" size={18} />
              ) : (
                <Text style={styles.mapModalConfirmText}>Confirm</Text>
              )}
            </TouchableOpacity>
          </View>

          <MapView
            key={`modal-${showMapModal}-${mapRegion.latitude}-${mapRegion.longitude}`}
            style={styles.map}
            initialRegion={mapRegion}
            provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
            onPress={handleMapPress}
            showsMyLocationButton
            cacheEnabled
          >
            <Marker
              coordinate={tempLocation}
              draggable
              onDragEnd={(e) => setTempLocation(e.nativeEvent.coordinate)}
              title="Job Location"
              description="Drag to adjust the exact location"
            />
          </MapView>

          <View style={styles.mapModalFooter}>
            <Text style={styles.mapHelpText}>
              Tap anywhere on the map or drag the pin to set the exact job location
            </Text>
          </View>
        </SafeAreaView>
      </Modal>

      <AddressPickerModal
        visible={addressPickerOpen}
        onClose={() => setAddressPickerOpen(false)}
        addresses={addresses}
        selectedAddress={
          addresses.find((a) => a.id === selectedSavedAddressId) || selectedAddress
        }
        coords={coords}
        locating={locating}
        onSelect={async (id) => {
          const address = addresses.find((item) => item.id === id);
          if (address) await applySavedAddress(address);
          else await selectAddress(id);
        }}
        onAdd={async (address) => {
          const saved = await addAddress(address);
          if (saved) await applySavedAddress(saved, { markUsed: false });
          return saved;
        }}
        onUseCurrentLocation={async () => {
          const saved = await useCurrentLocationAsAddress();
          if (saved) await applySavedAddress(saved, { markUsed: false });
          return saved;
        }}
        onDelete={removeAddress}
      />
    </SafeAreaView>
  );
};

const getStyles = (currentTheme, isDark, bottomInset = 0) => {
  const surface = currentTheme.background || "#FFFFFF";
  const card = currentTheme.cardBackground || (isDark ? "#1A1A1A" : "#FFFFFF");
  const text = currentTheme.text || "#101114";
  const muted = currentTheme.subText || "#656B7A";
  const border = currentTheme.border || "#E7E1EF";
  const soft = isDark ? "#2A2034" : "#F5ECFF";
  const inputBg = isDark ? currentTheme.background3 || "#2A2A2A" : "#FAFAFC";
  const accentSoft = isDark ? "#2A2034" : "#F7F2FF";

  return StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: surface,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 16,
      paddingTop: Platform.OS === "android" ? 12 : 4,
      paddingBottom: 8,
      minHeight: 52,
    },
    backButton: {
      width: 36,
      height: 36,
      justifyContent: "center",
    },
    headerCenter: {
      flex: 1,
      alignItems: "center",
    },
    textArea: {
      flex: 1,
      minHeight: 92,
      color: text,
      fontSize: 14,
      fontWeight: "500",
      lineHeight: 20,
      paddingTop: 0,
      paddingBottom: 0,
      paddingRight: 40,
      textAlignVertical: "top",
    },
    micBtn: {
      position: "absolute",
      bottom: 10,
      right: 10,
      width: 36,
      height: 36,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: isDark ? "#3A2A55" : "#E8D9FF",
      backgroundColor: soft,
      alignItems: "center",
      justifyContent: "center",
      zIndex: 999,
      elevation: 10,
    },
    headerTitle: {
      color: text,
      fontSize: 18,
      fontWeight: "700",
    },
    headerSubtitle: {
      color: muted,
      fontSize: 13,
      marginTop: 2,
      textAlign: "center",
      lineHeight: 18,
    },
    headerSpacer: {
      width: 36,
    },
    scrollContent: {
      paddingHorizontal: 16,
      paddingBottom: (Platform.OS === "ios" ? 120 : 100) + bottomInset,
    },
    segment: {
      flexDirection: "row",
      backgroundColor: isDark ? "#1B1B1B" : "#F3F0F7",
      borderRadius: 12,
      padding: 4,
      marginTop: 8,
      borderWidth: 1,
      borderColor: border,
    },
    segmentItem: {
      flex: 1,
      minHeight: 40,
      borderRadius: 10,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    segmentItemActive: {
      backgroundColor: PURPLE,
    },
    segmentText: {
      color: text,
      fontSize: 14,
      fontWeight: "700",
    },
    segmentTextActive: {
      color: "#FFFFFF",
    },
    selectionBanner: {
      marginTop: 12,
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 14,
      backgroundColor: soft,
      borderWidth: 1,
      borderColor: isDark ? "#3A2A55" : "#E8D9FF",
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    selectionBannerText: {
      flex: 1,
    },
    selectionTitle: {
      color: text,
      fontSize: 14,
      fontWeight: "700",
    },
    selectionSubtitle: {
      color: muted,
      fontSize: 13,
      marginTop: 2,
      fontWeight: "500",
    },
    section: {
      marginTop: 18,
    },
    hiddenSection: {
      height: 0,
      overflow: "hidden",
      marginTop: 0,
      padding: 0,
      borderWidth: 0,
    },
    preWarmContainer: {
      position: "absolute",
      top: -300,
      left: 0,
      width: 300,
      height: 300,
      overflow: "hidden",
    },
    preWarmMap: {
      width: 300,
      height: 300,
    },
    locationHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 8,
    },
    savedAddressLink: {
      color: PURPLE,
      fontSize: 13,
      fontWeight: "700",
    },
    savedAddressChips: {
      paddingBottom: 8,
    },
    // One swipeable page = exactly 2 cards, sized to the measured row width
    savedAddressPage: {
      flexDirection: "row",
      gap: SAVED_ADDRESS_GAP,
      paddingHorizontal: SAVED_ADDRESS_GAP / 2,
    },
    savedAddressChip: {
      maxWidth: 200,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: card,
      paddingHorizontal: 12,
      paddingVertical: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    savedAddressChipActive: {
      backgroundColor: PURPLE,
      borderColor: PURPLE,
    },
    // Slide dots below the cards: track which 2-card page is visible
    savedAddressDotsRow: {
      flexDirection: "row",
      alignSelf: "center",
      gap: 6,
      marginTop: 2,
      marginBottom: 6,
    },
    savedAddressDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: PURPLE,
      opacity: 0.28,
    },
    savedAddressDotActive: {
      width: 16, // active dot stretches into a pill
      opacity: 1,
    },
    savedAddressChipText: {
      flex: 1,
      minWidth: 0,
    },
    savedAddressChipLabel: {
      color: text,
      fontSize: 14,
      fontWeight: "700",
    },
    savedAddressChipLabelActive: {
      color: "#FFFFFF",
    },
    savedAddressChipSub: {
      color: muted,
      fontSize: 12,
      fontWeight: "500",
      marginTop: 1,
    },
    savedAddressChipSubActive: {
      color: "rgba(255,255,255,0.85)",
    },
    // Full-width "+ Add" button below the cards — same field styling as inputRow
    addAddressButton: {
      alignSelf: "stretch",
      minHeight: 48,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: card,
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      marginTop: 2,
      marginBottom: 10,
    },
    addAddressButtonText: {
      color: PURPLE,
      fontSize: 14,
      fontWeight: "700",
    },
    label: {
      color: text,
      fontSize: 14,
      fontWeight: "700",
      marginBottom: 8,
      marginLeft: 4,
    },
    helperInline: {
      color: muted,
      fontSize: 13,
      fontWeight: "500",
    },
    labelInline: {
      marginBottom: 0,
    },
    labelRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginBottom: 8,
      marginLeft: 4,
    },
    inputRow: {
      minHeight: 48,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: card,
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      marginBottom: 10,
    },
    inputRowError: {
      borderColor: "#DC2626",
      backgroundColor: isDark ? "rgba(220,38,38,0.12)" : "#FEF2F2",
    },
    inputFlex: {
      flex: 1,
      color: text,
      fontSize: 14,
      fontWeight: "500",
      paddingVertical: 10,
    },
    placeholder: {
      color: muted,
    },
    pickerWrap: {
      minHeight: 48,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: card,
      paddingLeft: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      overflow: "hidden",
    },
    pickerOuter: {
      flex: 1,
      marginBottom: 0,
      marginVertical: 0,
    },
    pickerInner: {
      backgroundColor: "transparent",
      borderRadius: 0,
      borderWidth: 0,
      minHeight: 48,
      paddingLeft: 0,
      paddingRight: 16,
    },
    helperText: {
      color: muted,
      fontSize: 13,
      marginBottom: 8,
      marginLeft: 4,
      lineHeight: 18,
    },
    paymentRow: {
      flexDirection: "row",
      gap: 10,
    },
    paymentCard: {
      flex: 1,
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: border,
      backgroundColor: card,
      paddingHorizontal: 16,
      paddingVertical: 14,
      minHeight: 80,
    },
    paymentCardActive: {
      borderColor: PURPLE,
      backgroundColor: soft,
    },
    paymentCardHalf: {
      flex: 0,
      width: "50%",
    },
    paymentCardTop: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 8,
    },
    radio: {
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 2,
      borderColor: border,
      alignItems: "center",
      justifyContent: "center",
    },
    radioActive: {
      borderColor: PURPLE,
    },
    radioDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: PURPLE,
    },
    paymentTitle: {
      color: text,
      fontSize: 14,
      fontWeight: "700",
    },
    paymentSub: {
      color: muted,
      fontSize: 13,
      marginTop: 2,
      fontWeight: "500",
    },
    durationRow: {
      flexDirection: "row",
      gap: 10,
    },
    durationOption: {
      flex: 1,
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: border,
      backgroundColor: card,
      paddingVertical: 14,
      alignItems: "center",
    },
    durationOptionActive: {
      borderColor: PURPLE,
      backgroundColor: isDark ? "rgba(123,44,191,0.15)" : "rgba(123,44,191,0.06)",
    },
    durationOptionText: {
      fontSize: 14,
      fontWeight: "600",
      color: muted,
    },
    durationOptionTextActive: {
      color: PURPLE,
    },
    budgetHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 6,
    },
    walletLink: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    walletLinkText: {
      color: PURPLE,
      fontSize: 13,
      fontWeight: "700",
    },
    walletCard: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: card,
      padding: 12,
      marginBottom: 8,
      gap: 6,
    },
    walletRow: {
      flexDirection: "row",
      justifyContent: "space-between",
    },
    walletLabel: {
      color: muted,
      fontSize: 13,
      fontWeight: "500",
    },
    walletAmount: {
      color: "#22C55E",
      fontSize: 13,
      fontWeight: "700",
    },
    walletReserved: {
      color: "#F59E0B",
      fontSize: 13,
      fontWeight: "700",
    },
    walletTotal: {
      color: text,
      fontSize: 13,
      fontWeight: "700",
    },
    currencyPrefix: {
      color: text,
      fontSize: 16,
      fontWeight: "700",
    },
    errorBlock: {
      marginTop: -2,
      marginBottom: 4,
    },
    errorText: {
      color: "#DC2626",
      fontSize: 12,
      fontWeight: "600",
    },
    addMoneyBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      marginTop: 4,
      alignSelf: "flex-start",
      backgroundColor: accentSoft,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
    },
    addMoneyText: {
      color: PURPLE,
      fontSize: 12,
      fontWeight: "700",
    },
    validatingText: {
      color: PURPLE,
      fontSize: 12,
      fontWeight: "600",
    },
    validText: {
      color: "#22C55E",
      fontSize: 12,
      fontWeight: "600",
    },
    addSkillsLink: {
      color: PURPLE,
      fontSize: 13,
      fontWeight: "700",
    },
    removeSkillBtn: {
      padding: 4,
    },
    skillInputContainer: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 10,
    },
    skillInput: {
      flex: 1,
      marginBottom: 0,
    },
    removeSkillButton: {
      marginLeft: 10,
      padding: 5,
    },
    addSkillButton: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 8,
      paddingHorizontal: 12,
      gap: 8,
    },
    addSkillText: {
      fontSize: 14,
      color: PURPLE,
      fontWeight: "600",
    },
    textAreaWrap: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: card,
      minHeight: 120,
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    textAreaRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
    },
    textAreaIconStyle: {
      marginTop: 2,
    },
    textArea: {
      flex: 1,
      minHeight: 80,
      color: text,
      fontSize: 14,
      fontWeight: "500",
      lineHeight: 20,
      paddingTop: 0,
      paddingBottom: 0,
      textAlignVertical: "top",
    },
    textAreaFooter: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 10,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: isDark ? "#2A1B3D" : "#F3E8FF",
    },
    charCountText: {
      fontSize: 12,
      color: muted,
      fontWeight: "500",
    },
    micBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: isDark ? "#3A2A55" : "#E8D9FF",
      backgroundColor: soft,
      alignItems: "center",
      justifyContent: "center",
    },
    micBtnActive: {
      borderColor: "#FF3B30",
      backgroundColor: isDark ? "#3A1515" : "#FFE5E5",
    },
    voiceNoteChip: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 6,
      marginTop: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: isDark ? "#2A1F3D" : "#F3E8FF",
    },
    voiceNoteText: {
      fontSize: 12,
      fontWeight: "600",
      color: isDark ? "#E9D5FF" : "#5B21B6",
    },
    uploadCard: {
      borderRadius: 12,
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: PURPLE,
      backgroundColor: soft,
      paddingHorizontal: 16,
      paddingVertical: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    uploadTextWrap: {
      flex: 1,
    },
    uploadTitle: {
      color: PURPLE,
      fontSize: 14,
      fontWeight: "700",
    },
    uploadSub: {
      color: muted,
      fontSize: 13,
      marginTop: 2,
      fontWeight: "500",
    },
    uploadedImages: {
      flexDirection: "row",
      flexWrap: "wrap",
      marginTop: 10,
      gap: 8,
    },
    imagePreviewContainer: {
      width: 80,
      height: 80,
      borderRadius: 10,
      overflow: "hidden",
      position: "relative",
      backgroundColor: accentSoft,
    },
    uploadedImage: {
      width: "100%",
      height: "100%",
    },
    docPreview: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      padding: 6,
    },
    docName: {
      color: muted,
      fontSize: 9,
      textAlign: "center",
      marginTop: 2,
    },
    removeButton: {
      position: "absolute",
      top: 4,
      right: 4,
      backgroundColor: "#3b006b",
      width: 20,
      height: 20,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
    },
    removeButtonText: {
      color: "#fff",
      fontSize: 10,
      fontWeight: "700",
    },
    couponInputRow: {
      flexDirection: "row",
      gap: 10,
      alignItems: "center",
    },
    couponInputWrap: {
      flex: 1,
      minHeight: 48,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: card,
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    applyCouponBtn: {
      height: 48,
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: PURPLE,
      backgroundColor: card,
      paddingHorizontal: 20,
      alignItems: "center",
      justifyContent: "center",
    },
    applyCouponBtnText: {
      color: PURPLE,
      fontSize: 14,
      fontWeight: "700",
    },
    actionRow: {
      flexDirection: "row",
      gap: 10,
      marginTop: 20,
      marginBottom: Platform.OS === "ios" ? 40 : 30,
    },
    draftBtn: {
      flex: 1,
      height: 48,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: card,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    draftBtnText: {
      color: text,
      fontSize: 14,
      fontWeight: "700",
    },
    submitBtn: {
      flex: 1.25,
      height: 48,
      borderRadius: 12,
      backgroundColor: PURPLE,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    submitBtnText: {
      color: "#FFFFFF",
      fontSize: 14,
      fontWeight: "700",
    },
    locationBtnsRow: {
      flexDirection: "row",
      gap: 10,
      marginBottom: 10,
    },
    primaryLocationBtn: {
      flex: 1,
      height: 48,
      borderRadius: 12,
      backgroundColor: PURPLE,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 12,
    },
    primaryLocationBtnText: {
      color: "#fff",
      fontSize: 14,
      fontWeight: "600",
      flexShrink: 1,
    },
    secondaryLocationBtn: {
      flex: 1,
      height: 48,
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: PURPLE,
      backgroundColor: "transparent",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 12,
    },
    secondaryLocationBtnText: {
      color: PURPLE,
      fontSize: 14,
      fontWeight: "600",
    },
    disabledBtn: {
      opacity: 0.5,
    },
    mapPreview: {
      height: 150,
      borderRadius: 14,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: border,
      backgroundColor: isDark ? "#1F1F1F" : "#EEF2F7",
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 10,
    },
    mapPlaceholder: {
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
      gap: 8,
    },
    mapPlaceholderText: {
      color: muted,
      fontSize: 12,
      textAlign: "center",
      fontWeight: "600",
    },
    mapOverlayBtn: {
      position: "absolute",
      alignSelf: "center",
      backgroundColor: isDark ? "#1A1A1A" : "#FFFFFF",
      borderWidth: 1.5,
      borderColor: PURPLE,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    mapOverlayBtnText: {
      color: PURPLE,
      fontSize: 14,
      fontWeight: "600",
    },
    tipBox: {
      backgroundColor: isDark ? "rgba(245,158,11,0.15)" : "#FFF8E7",
      borderRadius: 10,
      padding: 10,
      marginTop: 4,
    },
    tipText: {
      color: isDark ? "#FBBF24" : "#92400E",
      fontSize: 12,
      lineHeight: 18,
      fontWeight: "500",
    },
    mapModalContainer: {
      flex: 1,
      backgroundColor: surface,
    },
    mapModalHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: PURPLE,
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    mapModalCloseButton: {
      padding: 4,
    },
    mapModalTitle: {
      color: "#fff",
      fontSize: 18,
      fontWeight: "700",
    },
    mapModalConfirmButton: {
      backgroundColor: "#22C55E",
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 8,
      minWidth: 78,
      alignItems: "center",
    },
    mapModalConfirmText: {
      color: "#fff",
      fontSize: 14,
      fontWeight: "700",
    },
    map: {
      flex: 1,
    },
    mapModalFooter: {
      backgroundColor: card,
      padding: 14,
      borderTopWidth: 1,
      borderTopColor: border,
    },
    mapHelpText: {
      color: muted,
      fontSize: 13,
      textAlign: "center",
      marginBottom: 6,
    },
    couponSection: {
      marginTop: 14,
    },
    couponTitle: {
      color: text,
      fontSize: 14,
      fontWeight: "700",
      marginBottom: 8,
      marginLeft: 4,
    },
    couponCard: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderWidth: 1,
      borderColor: border,
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 14,
      marginBottom: 8,
      backgroundColor: card,
    },
    couponCardDisabled: {
      opacity: 0.5,
    },
    couponCardSelected: {
      borderColor: PURPLE,
      backgroundColor: soft,
    },
    couponLeft: {
      flex: 1,
    },
    couponDiscount: {
      color: PURPLE,
      fontSize: 14,
      fontWeight: "700",
    },
    couponCode: {
      color: text,
      fontSize: 12,
      fontWeight: "700",
      marginTop: 2,
      letterSpacing: 0.5,
    },
    couponMinBooking: {
      color: muted,
      fontSize: 13,
      marginTop: 2,
      fontWeight: "500",
    },
    couponTextDisabled: {
      color: muted,
    },
    couponRadio: {
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 2,
      borderColor: PURPLE,
      alignItems: "center",
      justifyContent: "center",
    },
    couponRadioDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: PURPLE,
    },
    couponSummary: {
      backgroundColor: soft,
      borderRadius: 10,
      padding: 12,
      marginTop: 4,
    },
    couponSummaryText: {
      color: PURPLE,
      fontSize: 13,
      fontWeight: "600",
    },
  });
};

export default JobRequirementsScreen;
