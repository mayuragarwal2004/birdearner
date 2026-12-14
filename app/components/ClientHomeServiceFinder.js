import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
} from "react";
import {
  FlatList,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useNavigation } from "@react-navigation/native";
import apiService from "../lib/apiService";
import { useTheme } from "../context/ThemeContext";

const PURPLE = "#7B2CFF";
const placeholderImageURL = "https://picsum.photos/seed/";
// Keep each home row short. The full list stays on the service listing screen.
const HOME_ROW_LIMIT = 8;



const ClientHomeServiceFinder = forwardRef(({ search = "" }, ref) => {
  const { theme, themeStyles } = useTheme();
  const currentTheme = themeStyles[theme];
  const isDark = theme === "dark";
  const styles = useMemo(
    () => getStyles(currentTheme, isDark),
    [currentTheme, isDark]
  );
  const navigation = useNavigation();

  const [freelanceServices, setFreelanceServices] = useState([]);
  const [householdServices, setHouseholdServices] = useState([]);

  const fetchServices = async () => {
    try {
      // The admin picks and orders these services in the web panel.
      const homeServices = await apiService.getHomepageServices();
      const picked = Array.isArray(homeServices) ? homeServices : [];

      const needsFallback =
        !picked.some((s) => s.category === "FREELANCE") ||
        !picked.some((s) => s.category === "HOUSEHOLD");

      let allServices = [];
      if (needsFallback) {
        const fetched = await apiService.getAllServices();
        allServices = Array.isArray(fetched) ? fetched : [];
      }

      const forCategory = (category) => {
        const fromHome = picked.filter((s) => s.category === category);
        const list = fromHome.length
          ? fromHome
          : allServices.filter((s) => s.category === category);
        return list.slice(0, HOME_ROW_LIMIT);
      };

      setFreelanceServices(forCategory("FREELANCE"));
      setHouseholdServices(forCategory("HOUSEHOLD"));
    } catch (error) {
      if (!error?.isAuthError) {
        console.error("Error fetching services:", error);
      }
      // If the home page list fails, show the full list so the screen still works.
      try {
        const fallback = await apiService.getAllServices();
        const list = Array.isArray(fallback) ? fallback : [];
        setFreelanceServices(
          list.filter((s) => s.category === "FREELANCE").slice(0, HOME_ROW_LIMIT)
        );
        setHouseholdServices(
          list.filter((s) => s.category === "HOUSEHOLD").slice(0, HOME_ROW_LIMIT)
        );
      } catch (fallbackError) {
        if (!fallbackError?.isAuthError) {
          console.error("Error fetching all services:", fallbackError);
        }
      }
    }
  };

  useEffect(() => {
    fetchServices();
  }, []);

  useImperativeHandle(ref, () => ({
    refreshCard: fetchServices,
  }));

  const lowerSearch = (search || "").trim().toLowerCase();

  const filteredFreelance = useMemo(() => {
    if (!lowerSearch) return freelanceServices;
    return freelanceServices.filter(
      (s) =>
        s.name?.toLowerCase().includes(lowerSearch) ||
        s.description?.toLowerCase().includes(lowerSearch)
    );
  }, [freelanceServices, lowerSearch]);

  const filteredHousehold = useMemo(() => {
    if (!lowerSearch) return householdServices;
    return householdServices.filter(
      (s) =>
        s.name?.toLowerCase().includes(lowerSearch) ||
        s.description?.toLowerCase().includes(lowerSearch)
    );
  }, [householdServices, lowerSearch]);

  const handleCardPress = async (id, name, category) => {
    try {
      await AsyncStorage.setItem(
        "selectedService",
        JSON.stringify({
          serviceId: id,
          serviceName: name,
          serviceType: category.toLowerCase(),
        })
      );
      navigation.navigate("Create Job");
    } catch (error) {
      console.error("Failed to save service selection:", error);
    }
  };

  const renderServiceCard = ({ item, rounded }) => {
    return (
      <TouchableOpacity
        onPress={() => handleCardPress(item.id, item.name, item.category)}
        activeOpacity={0.85}
        style={styles.serviceCard}
      >
        <Image
          source={{
            uri: item.imageUrl
              ? apiService.loadImageURI(item.imageUrl)
              : `${placeholderImageURL}${encodeURIComponent(item.name)}/160/160`,
          }}
          style={[styles.serviceImage, rounded && styles.serviceImageRound]}
          resizeMode="cover"
        />
        <Text style={styles.serviceText} numberOfLines={2}>
          {item.name}
        </Text>
      </TouchableOpacity>
    );
  };

  return (
    <View>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Freelance Services</Text>
        <TouchableOpacity onPress={() => navigation.navigate("ServiceListing", { category: "FREELANCE" })}>
          <Text style={styles.viewAll}>View all</Text>
        </TouchableOpacity>
      </View>
      <FlatList
        data={filteredFreelance}
        renderItem={({ item }) => renderServiceCard({ item, rounded: true })}
        keyExtractor={(item) => item.id}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.carousel}
        ListEmptyComponent={
          <Text style={styles.emptyText}>No freelance services found</Text>
        }
      />

      <View style={[styles.sectionHeader, styles.sectionHeaderSpaced]}>
        <Text style={styles.sectionTitle}>Household Services</Text>
        <TouchableOpacity onPress={() => navigation.navigate("ServiceListing", { category: "HOUSEHOLD" })}>
          <Text style={styles.viewAll}>View all</Text>
        </TouchableOpacity>
      </View>
      <FlatList
        data={filteredHousehold}
        renderItem={({ item }) => renderServiceCard({ item, rounded: false })}
        keyExtractor={(item) => item.id}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.carousel}
        ListEmptyComponent={
          <Text style={styles.emptyText}>No household services found</Text>
        }
      />
    </View>
  );
});

const getStyles = (theme, isDark) => {
  const text = theme.text || "#101114";
  const muted = theme.subText || "#656B7A";
  const border = theme.border || "#E7E1EF";
  const soft = isDark ? "#2A2034" : "#F3EAFF";

  return StyleSheet.create({
    sectionHeader: {
      marginTop: 6,
      marginBottom: 8,
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    sectionHeaderSpaced: {
      marginTop: 16,
    },
    sectionTitle: {
      color: text,
      fontSize: 16,
      fontWeight: "700",
    },
    viewAll: {
      color: PURPLE,
      fontSize: 12,
      fontWeight: "700",
    },
    carousel: {
      paddingHorizontal: 12,
      gap: 2,
    },
    serviceCard: {
      width: 90,
      marginHorizontal: 4,
      alignItems: "flex-start",
    },
    serviceImage: {
      width: 90,
      height: 90,
      borderRadius: 14,
      backgroundColor: soft,
      borderWidth: 1,
      borderColor: border,
    },
    serviceImageRound: {
      borderRadius: 22,
    },
    serviceText: {
      marginTop: 6,
      fontSize: 12,
      fontWeight: "700",
      color: text,
      lineHeight: 15,
    },
    servicePrice: {
      marginTop: 2,
      fontSize: 11,
      fontWeight: "600",
      color: muted,
    },
    emptyText: {
      color: muted,
      paddingHorizontal: 8,
      paddingVertical: 12,
      fontSize: 12,
      fontWeight: "600",
    },
  });
};

export default ClientHomeServiceFinder;
