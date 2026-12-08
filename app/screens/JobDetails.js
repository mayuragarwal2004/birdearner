import KeyboardAwareScrollView from "../components/KeyboardAwareScrollView";
import React, { useState, useEffect, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
  Alert,
  StatusBar,
  Platform,
  TextInput,
  ActivityIndicator,
  Linking,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "@react-navigation/native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import ImageViewer from "react-native-image-zoom-viewer";
import { useTheme } from "../context/ThemeContext";
import { useAuth } from "../context/NewAuthContext";
import apiService from "../lib/apiService";
import { payAmountToWallet } from "../lib/walletTopUp";
import EmergencyCancelReasonModal from "../components/chat/EmergencyCancelReasonModal";

const JobDetailsScreen = ({ route, navigation }) => {
  const { formData } = route.params;
  const [modalVisible, setModalVisible] = useState(false);
  const [images, setImages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [emergencyModalVisible, setEmergencyModalVisible] = useState(false);
  const [currentJob, setCurrentJob] = useState(formData);
  const [walletData, setWalletData] = useState(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [otpInput, setOtpInput] = useState("");
  const [priceModalVisible, setPriceModalVisible] = useState(false);
  const [requestedPrice, setRequestedPrice] = useState("");
  const [priceReason, setPriceReason] = useState("");
  const [disputeModalVisible, setDisputeModalVisible] = useState(false);
  const [disputeReasonText, setDisputeReasonText] = useState("");
  const [selectedDisputeChip, setSelectedDisputeChip] = useState("Work not completed as agreed");

  const disputeReasonChips = [
    "Work not completed as agreed",
    "Client refusing cash payment",
    "Freelancer asked for extra money",
    "Work quality or scope mismatch",
    "Freelancer failed to show up / delayed",
    "Other issue",
  ];

  const { userData } = useAuth();
  const isClient = userData?.userType === "CLIENT" || userData?.client?.id === (currentJob.clientId || currentJob.client?.id);

  const fetchWalletInfo = useCallback(async () => {
    setWalletLoading(true);
    try {
      const res = await apiService.getClientWalletInfo();
      if (res && res.success) {
        setWalletData(res.data);
      }
    } catch (err) {
      console.error("Failed to fetch wallet info in JobDetails:", err);
    } finally {
      setWalletLoading(false);
    }
  }, []);

  const refreshJob = useCallback(async (jobId) => {
    try {
      const fresh = await apiService.getJobById(jobId);
      if (fresh) setCurrentJob((prev) => ({ ...prev, ...fresh }));
    } catch (err) {
      console.error("Failed to refresh job in JobDetails:", err);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      fetchWalletInfo();
      if (currentJob?.id) {
        refreshJob(currentJob.id);
      }
    }, [fetchWalletInfo, refreshJob, currentJob?.id])
  );

  const budgetNum = parseFloat(currentJob?.budget || currentJob?.budgetAmount || 0);
  const isPlatformPayment = (currentJob?.paymentMethod || formData?.paymentMethod) === "PLATFORM";
  const pendingPenalty = parseFloat(walletData?.pendingPenaltyAmount?.toString() || "0");
  const totalRequired = isPlatformPayment ? (budgetNum + pendingPenalty) : budgetNum;
  const availableBalance = walletData?.availableBalance || 0;
  const remainingAmount = Math.max(0, totalRequired - availableBalance);
  const isInsufficient = isPlatformPayment && availableBalance < totalRequired;

  const { theme, themeStyles } = useTheme();
  const currentTheme = themeStyles[theme] || themeStyles.light;
  const styles = getStyles(currentTheme);

  const openImageModal = (imageUri) => {
    setImages([{ url: imageUri }]);
    setModalVisible(true);
  };

  // Pays only the shortfall through the active payment gateway (the wallet is credited with it), then posts the job.
  // The job's full budget is then reserved from the wallet by the existing create-job step.
  const payShortfallAndPost = async () => {
    const paid = await payAmountToWallet({
      amount: remainingAmount,
      name: userData?.fullName || "Client",
      email: userData?.email || "",
      phone: userData?.mobile || "",
      description: `Job amount top-up ${formatCurrency(remainingAmount)}`,
    });
    if (!paid.success) {
      if (!paid.cancelled) Alert.alert("Payment Failed", paid.message);
      return;
    }
    handleSubmit({ paidShortfall: true });
  };

  const handleSubmit = (options = {}) => {
    if (!currentJob.id) {
      if (!options.paidShortfall && isPlatformPayment && isInsufficient) {
        Alert.alert(
          "Insufficient Wallet Balance",
          `Your wallet balance is ${formatCurrency(availableBalance)}. Pay ${formatCurrency(remainingAmount)} to cover this job${pendingPenalty > 0 ? ` (Job: ${formatCurrency(budgetNum)} + Penalty: ${formatCurrency(pendingPenalty)})` : ""}.`,
          [
            { text: "Cancel", style: "cancel" },
            { text: "Pay and Post Job", onPress: payShortfallAndPost },
          ]
        );
        return;
      }

      Alert.alert(
        "Confirm Job Submission",
        "Are you sure you want to confirm and post this job?",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Confirm & Post Job",
            onPress: async () => {
              try {
                setLoading(true);

                let finalImages = [];
                if (Array.isArray(currentJob.portfolioImages)) {
                  for (const img of currentJob.portfolioImages) {
                    if (img && img.uri && (img.uri.startsWith("file:") || img.uri.startsWith("content:"))) {
                      const uploadRes = await apiService.uploadImage(img, "job_portfolios");
                      if (uploadRes.success && uploadRes.url) {
                        finalImages.push(uploadRes.url);
                      }
                    } else if (typeof img === "string") {
                      finalImages.push(img);
                    } else if (img?.uri || img?.url) {
                      finalImages.push(img.uri || img.url);
                    }
                  }
                }

                // Voice note goes last, so the picture attachments keep their order
                if (currentJob.voiceNote?.uri) {
                  const voiceRes = await apiService.uploadImage(currentJob.voiceNote, "job_voice_notes");
                  if (!voiceRes?.success || !voiceRes.url) {
                    throw new Error("Could not upload the voice note. Please try again.");
                  }
                  finalImages.push(voiceRes.url);
                }

                const jobDataToSubmit = {
                  jobTitle: String(currentJob.jobTitle || "").trim(),
                  jobDescription: String(currentJob.jobDes || currentJob.jobDescription || "").trim(),
                  jobCategory: currentJob.freelancerType || currentJob.jobCategory || "General",
                  jobSubCategory: currentJob.freelancerType || currentJob.jobSubCategory || "General",
                  skillsRequired: (currentJob.skills || [])
                    .map((s) => String(s || "").trim())
                    .filter(Boolean),
                  projectType: currentJob.jobType || "Remote",
                  budgetType: "Fixed",
                  budgetAmount: parseFloat(currentJob.budget),
                  workDurationDays: Number(currentJob.workDurationDays || 1),
                  attachedFiles: finalImages,
                  location: currentJob.jobLocation,
                  latitude: currentJob.latitude,
                  longitude: currentJob.longitude,
                  serviceId: currentJob.serviceId,
                  paymentMethod: currentJob.paymentMethod || "PLATFORM",
                  birdFeeAmount: currentJob.birdFeeAmount != null ? parseFloat(currentJob.birdFeeAmount) : undefined,
                  birdFeePaid: (currentJob.paymentMethod || "PLATFORM") === "PLATFORM",
                  selectedCouponId: currentJob.selectedCoupon?.id || null,
                };

                const res = await apiService.createJob(jobDataToSubmit);
                if (res) {
                  const createdJob = res.data || res;
                  await AsyncStorage.removeItem("jobRequirementsDraft");
                  navigation.navigate("JobPostedSuccess", {
                    jobData: jobDataToSubmit,
                    createdJob,
                  });
                } else {
                  Alert.alert("Error", "Failed to create job.");
                }
              } catch (err) {
                Alert.alert("Error", err.message || "Failed to submit job");
              } finally {
                setLoading(false);
              }
            },
          },
        ]
      );
    } else {
      navigation.navigate("JobSubmissionTimmer", { formData: currentJob });
    }
  };

  const handleExtendDeadline = async () => {
    try {
      setLoading(true);
      const res = await apiService.extendApplicationDeadline(currentJob.id);
      Alert.alert("Success", "Application deadline extended by +24 hours.");
      if (res) setCurrentJob({ ...currentJob, ...res });
    } catch (err) {
      Alert.alert("Error", err.message || "Failed to extend deadline");
    } finally {
      setLoading(false);
    }
  };

  const handlePhysicalProgress = async (action, extraPayload = {}) => {
    try {
      setLoading(true);
      const payload = typeof extraPayload === 'string' ? { otpCode: extraPayload } : extraPayload;
      const res = await apiService.updatePhysicalJobProgress(currentJob.id, action, payload);
      Alert.alert("Success", `Status updated: ${action}`);
      if (res?.data) setCurrentJob({ ...currentJob, ...res.data });
    } catch (err) {
      Alert.alert("Error", err.message || "Failed to update progress");
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmRaiseDispute = async () => {
    const finalReason = disputeReasonText.trim() || selectedDisputeChip;
    if (!finalReason) {
      Alert.alert("Reason Required", "Please select or type a reason for raising the dispute.");
      return;
    }
    try {
      setLoading(true);
      setDisputeModalVisible(false);
      const res = await apiService.updatePhysicalJobProgress(currentJob.id, "RAISE_DISPUTE", { reason: finalReason });
      Alert.alert("Dispute Raised", "Your dispute has been submitted to support for review.");
      if (res?.data) setCurrentJob({ ...currentJob, ...res.data });
    } catch (err) {
      Alert.alert("Error", err.message || "Failed to raise dispute");
    } finally {
      setLoading(false);
    }
  };

  const handleRespondWork = async (decision, notes = "") => {
    if (decision === "ACCEPT") {
      Alert.alert(
        "Are you sure?",
        "Please accept the work only after you have fully reviewed and are satisfied with the final result. Once accepted, the payment will be released according to BirdEarner's payment policy.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Accept Work",
            style: "default",
            onPress: () => submitRespondWork("ACCEPT", notes),
          },
        ]
      );
      return;
    }
    await submitRespondWork(decision, notes);
  };

  const submitRespondWork = async (decision, notes = "") => {
    try {
      setLoading(true);
      const res = await apiService.respondToDigitalWork(currentJob.id, decision, notes);
      Alert.alert("Success", decision === "ACCEPT" ? "Work accepted! Payment released." : "Revision requested.");
      if (res?.data) setCurrentJob({ ...currentJob, ...res.data });
    } catch (err) {
      Alert.alert("Error", err.message || "Failed to respond");
    } finally {
      setLoading(false);
    }
  };

  const handleRequestPriceChange = async () => {
    const num = parseFloat(requestedPrice);
    if (isNaN(num) || num <= 0 || !priceReason.trim()) {
      Alert.alert("Validation Error", "Please enter a valid requested price and reason.");
      return;
    }
    try {
      setLoading(true);
      const res = await apiService.requestScopePriceChange(currentJob.id, num, priceReason.trim());
      Alert.alert("Success", "Price change request sent to client.");
      setPriceModalVisible(false);
      if (res?.data) setCurrentJob({ ...currentJob, ...res.data });
    } catch (err) {
      Alert.alert("Error", err.message || "Failed to request price change");
    } finally {
      setLoading(false);
    }
  };

  // Accepting a revised price reserves the extra amount from the wallet. If the wallet is short,
  // only the shortfall is paid through the active payment gateway first, then the price is accepted.
  const acceptRevisedPrice = async () => {
    try {
      const newAmount = Number(currentJob.priceChangeRequested) || 0;
      const currentAmount = Number(currentJob.negotiatedAmount || currentJob.budgetAmount) || 0;
      const extra = newAmount - currentAmount;

      if (currentJob.paymentMethod === "PLATFORM" && extra > 0) {
        const walletRes = await apiService.getClientWalletInfo();
        const available = Number(walletRes?.data?.availableBalance) || 0;
        const shortfall = Math.round((extra - available) * 100) / 100;

        if (shortfall > 0) {
          const paid = await payAmountToWallet({
            amount: shortfall,
            name: userData?.fullName || "Client",
            email: userData?.email || "",
            phone: userData?.mobile || "",
            description: `Revised job amount top-up ${formatCurrency(shortfall)}`,
          });
          if (!paid.success) {
            if (!paid.cancelled) Alert.alert("Payment Failed", paid.message);
            return;
          }
        }
      }

      await submitPriceResponse(true);
    } catch (err) {
      Alert.alert("Error", err.message || "Could not accept the revised price");
    }
  };

  const handleRespondPriceChange = (accept) => {
    if (accept) {
      acceptRevisedPrice();
      return;
    }
    Alert.alert(
      "Reject price change?",
      "Rejecting this will auto-accept the submission and the job will be completed. No further versions will be provided.",
      [
        { text: "Back", style: "cancel" },
        { text: "Reject", style: "destructive", onPress: () => submitPriceResponse(false) },
      ]
    );
  };

  const submitPriceResponse = async (accept) => {
    try {
      setLoading(true);
      const res = await apiService.respondToScopePriceChange(currentJob.id, accept);
      const updated = res?.data ?? res;
      if (accept) {
        Alert.alert("Notice", "Price change accepted.");
      } else if (updated?.jobStatus === "COMPLETED") {
        Alert.alert("Job completed", "The submission was auto-accepted and the job is completed. No further versions will be provided.");
      } else {
        Alert.alert("Notice", "Booking cancelled due to scope mismatch.");
      }
      if (updated) setCurrentJob({ ...currentJob, ...updated });
    } catch (err) {
      Alert.alert("Error", err.message || "Failed to respond to price change");
    } finally {
      setLoading(false);
    }
  };

  const formatDate = (dateString) => {
    if (!dateString) return "Not set";
    try {
      const date = new Date(dateString);
      if (isNaN(date.getTime())) return dateString;
      return date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    } catch (error) {
      return dateString || "Date not available";
    }
  };

  const formatCurrency = (amount) => {
    if (amount == null) return "\u20B90";
    try {
      const num = Number(amount);
      if (isNaN(num)) return `\u20B9${amount}`;
      return `\u20B9${num.toLocaleString("en-IN")}`;
    } catch (error) {
      return `\u20B9${amount}`;
    }
  };

  const clientName =
    userData?.client?.companyName ||
    userData?.fullName ||
    "Your Profile";
  const clientType = `Client \u2022 ${userData?.client?.organizationType || "Individual"}`;
  const companyName = userData?.client?.address || "Your Company";

  const pType = (formData.jobType || formData.projectType || "").toLowerCase();
  const loc = (formData.jobLocation || "").toLowerCase();
  const isRemote = pType.includes("remote") || (loc.includes("remote") && !pType.includes("on-site"));

  const attachedFiles = formData.portfolioImages || [];
  const filesCount = attachedFiles.length;

  const skillsList = Array.isArray(formData.skills)
    ? formData.skills
    : typeof formData.skills === "string"
    ? formData.skills.split(",").map((s) => s.trim()).filter(Boolean)
    : [];

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />

      {modalVisible && images.length > 0 && (
        <Modal
          visible={modalVisible}
          transparent={true}
          onRequestClose={() => setModalVisible(false)}
        >
          <ImageViewer
            imageUrls={images}
            enableSwipeDown={true}
            onSwipeDown={() => setModalVisible(false)}
            renderIndicator={() => null}
            renderHeader={() => (
              <TouchableOpacity
                onPress={() => setModalVisible(false)}
                style={styles.modalCloseButton}
              >
                <Ionicons name="arrow-back" size={24} color="#fff" />
              </TouchableOpacity>
            )}
          />
        </Modal>
      )}

      <View style={styles.topHeader}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.headerIconButton}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons name="arrow-back" size={22} color="#1F192F" />
        </TouchableOpacity>
        <View style={styles.headerTitleContainer}>
          <Text style={styles.headerTitle}>Job Details</Text>
          <Text style={styles.headerSubtitle}>
            Review job information before confirming
          </Text>
        </View>
        <View style={{ width: 34 }} />
      </View>

      <KeyboardAwareScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.modeBadgeContainer}>
          <View style={styles.modeBadge}>
            <Ionicons
              name={isRemote ? "laptop-outline" : "location"}
              size={15}
              color="#FFFFFF"
              style={{ marginRight: 6 }}
            />
            <Text style={styles.modeBadgeText}>
              {isRemote ? "Remote" : "On-site"}
            </Text>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.iconCircle}>
              <Ionicons name="person-outline" size={18} color="#6B21A8" />
            </View>
            <Text style={styles.cardHeaderTitle}>Client Information</Text>
          </View>
          <View style={styles.cardContentPadding}>
            <Text style={styles.clientNameText}>{clientName}</Text>
            <Text style={styles.clientMetaText}>{clientType}</Text>
            <View style={styles.locationPinRow}>
              <Ionicons name="location-outline" size={14} color="#EF4444" style={{ marginRight: 4 }} />
              <Text style={styles.companyNameText}>{companyName}</Text>
            </View>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.iconCircle}>
              <Ionicons name="document-text-outline" size={18} color="#6B21A8" />
            </View>
            <Text style={styles.cardHeaderTitle}>Job Description</Text>
          </View>
          <View style={styles.cardContentPadding}>
            <Text style={styles.jobTitleText}>
              {formData.jobTitle || "Job Title"}
            </Text>
            <Text style={styles.jobDescriptionBodyText}>
              {formData.jobDes || "No description provided"}
            </Text>
            {skillsList.length > 0 && (
              <View style={styles.skillsContainer}>
                <Text style={styles.skillsLabel}>Skills:</Text>
                <Text style={styles.skillsText}>
                  {skillsList.join(", ")}
                </Text>
              </View>
            )}
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.iconCircle}>
              <Ionicons name="wallet-outline" size={18} color="#6B21A8" />
            </View>
            <Text style={styles.cardHeaderTitle}>Payment Method</Text>
          </View>
          <View style={styles.cardContentPadding}>
            <View style={styles.paymentMethodRow}>
              <View style={styles.paymentIconSquare}>
                <Ionicons
                  name={isPlatformPayment ? "shield-checkmark-outline" : "cash-outline"}
                  size={20}
                  color="#6B21A8"
                />
              </View>
              <View style={styles.paymentTextCol}>
                <Text style={styles.paymentTitle}>
                  {isPlatformPayment ? "Platform Payment" : "Cash Payment"}
                </Text>
                <Text style={styles.paymentSubtitle}>
                  {isPlatformPayment
                    ? "Payment will be processed securely through BirdEarner"
                    : "You will handle payment directly with the freelancer"}
                </Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.gridRow}>
          <View style={[styles.card, styles.gridCard]}>
            <View style={styles.gridCardHeader}>
              <View style={styles.smallIconCircle}>
                <Text style={styles.rupeeIconSymbol}>{"\u20B9"}</Text>
              </View>
              <Text style={styles.gridCardLabel}>Budget</Text>
            </View>
            <Text style={styles.gridCardValue}>
              {formatCurrency(formData.budget)}
            </Text>
          </View>
          <View style={[styles.card, styles.gridCard]}>
            <View style={styles.gridCardHeader}>
              <View style={styles.smallIconCircle}>
                <Ionicons name="calendar-outline" size={15} color="#6B21A8" />
              </View>
              <Text style={styles.gridCardLabel}>Work Duration</Text>
            </View>
            <Text style={styles.gridCardValue}>
              {formData.workDurationDays || 1} {formData.workDurationDays === 1 ? "Day" : "Days"}
            </Text>
            <Text style={styles.gridCardSubtext}>After booking confirmed</Text>
          </View>
        </View>

        <View style={styles.gridRow}>
          <View style={[styles.card, styles.gridCard]}>
            <View style={styles.gridCardHeader}>
              <View style={styles.smallIconCircle}>
                <Ionicons name="location-outline" size={15} color="#6B21A8" />
              </View>
              <Text style={styles.gridCardLabel}>Location</Text>
            </View>
            <Text style={styles.gridCardValue} numberOfLines={2}>
              {formData.jobLocation || "Remote"}
            </Text>
            <Text style={styles.gridCardSubtext}>
              {isRemote ? "Work from anywhere" : "On-site Work"}
            </Text>
          </View>
          <View style={[styles.card, styles.gridCard]}>
            <View style={styles.gridCardHeader}>
              <View style={styles.smallIconCircle}>
                <Ionicons name="pricetag-outline" size={15} color="#6B21A8" />
              </View>
              <Text style={styles.gridCardLabel}>Category</Text>
            </View>
            <Text style={styles.gridCardValue} numberOfLines={1}>
              {formData.freelancerType || formData.jobCategory || "General"}
            </Text>
            <Text style={styles.gridCardSubtext} numberOfLines={1}>
              {formData.subcategory || "Design & Creative"}
            </Text>
          </View>
        </View>

        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() => {
            if (filesCount > 0) {
              openImageModal(attachedFiles[0].uri);
            } else {
              Alert.alert("No Attachments", "No files are attached to this job.");
            }
          }}
          style={styles.card}
        >
          <View style={styles.attachmentsRow}>
            <View style={styles.attachmentsLeft}>
              <View style={styles.iconCircle}>
                <Ionicons name="attach-outline" size={18} color="#6B21A8" />
              </View>
              <View style={{ marginLeft: 12 }}>
                <Text style={styles.attachmentsTitle}>View Attachments</Text>
                <Text style={styles.attachmentsSubtext}>
                  {filesCount > 0
                    ? `${filesCount} file${filesCount > 1 ? "s" : ""} attached`
                    : "No files attached"}
                </Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#6B21A8" />
          </View>
        </TouchableOpacity>

        <View style={styles.card}>
          <View style={styles.statusCardRow}>
            <View style={styles.iconCircle}>
              <Ionicons name="time-outline" size={20} color="#6B21A8" />
            </View>
            <View style={styles.statusContentCol}>
              <Text style={styles.statusLabelText}>Job Status & Timelines</Text>
              <View style={styles.statusBadgeRow}>
                <View style={styles.statusPill}>
                  <Text style={styles.statusPillText}>
                    {currentJob.jobStatus === "WORK_ACCEPTED" ? "WORK DONE" : currentJob.jobStatus === "CLOSED" ? "COMPLETED" : currentJob.jobStatus || "OPEN"}
                  </Text>
                </View>
              </View>
              {currentJob.assignedFreelancerId && (currentJob.workDeadline || currentJob.deadlineDate) ? (
                <Text style={styles.statusNoticeText}>
                  Work Deadline: {formatDate(currentJob.workDeadline || currentJob.deadlineDate)} ({currentJob.workDurationDays || 1} Day{(currentJob.workDurationDays || 1) > 1 ? "s" : ""})
                </Text>
              ) : (
                <Text style={styles.statusNoticeText}>
                  Duration: {currentJob.workDurationDays || 1} Day{(currentJob.workDurationDays || 1) > 1 ? "s" : ""} (Deadline starts upon freelancer assignment)
                </Text>
              )}
            </View>
          </View>
        </View>

        {/* Submitted work (digital path): file + notes viewable by client/freelancer */}
        {currentJob?.submittedWorkData?.fileUrl ? (
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.iconCircle}>
                <Ionicons name="document-attach-outline" size={18} color="#6B21A8" />
              </View>
              <Text style={styles.cardHeaderTitle}>Submitted Work</Text>
            </View>
            <View style={styles.cardContentPadding}>
              <Text style={styles.statusNoticeText}>
                Version {currentJob.submittedWorkData.version || 1}
                {currentJob.submittedWorkData.submittedAt
                  ? ` • Submitted ${formatDate(currentJob.submittedWorkData.submittedAt)}`
                  : ""}
              </Text>
              {currentJob.submittedWorkData.notes ? (
                <Text style={{ fontSize: 13, color: "#4B5563", marginTop: 6 }}>
                  {currentJob.submittedWorkData.notes}
                </Text>
              ) : null}
              <TouchableOpacity
                style={{
                  backgroundColor: "#6B21A8",
                  borderRadius: 10,
                  paddingVertical: 10,
                  alignItems: "center",
                  marginTop: 10,
                  flexDirection: "row",
                  justifyContent: "center",
                }}
                activeOpacity={0.8}
                onPress={() =>
                  Linking.openURL(currentJob.submittedWorkData.fileUrl).catch(() =>
                    Alert.alert("Error", "Unable to open the submitted file.")
                  )
                }
              >
                <Ionicons name="open-outline" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 13 }}>
                  Open Submitted File
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* Section for Wallet Balance & Payment Setup (when client is reviewing job before creation) */}
        {!currentJob.id && (
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <View style={styles.iconCircle}>
                <Ionicons name="wallet-outline" size={18} color="#6B21A8" />
              </View>
              <Text style={styles.cardHeaderTitle}>Wallet Balance & Payment Setup</Text>
            </View>
            <View style={styles.cardContentPadding}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 6 }}>
                <Text style={{ fontSize: 13, color: "#6B7280" }}>Job Budget:</Text>
                <Text style={{ fontSize: 14, fontWeight: "700", color: "#1F192F" }}>{formatCurrency(budgetNum)}</Text>
              </View>

              {pendingPenalty > 0 && (
                <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 6 }}>
                  <Text style={{ fontSize: 13, color: "#EF4444" }}>Outstanding Penalty:</Text>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: "#EF4444" }}>{formatCurrency(pendingPenalty)}</Text>
                </View>
              )}

              {pendingPenalty > 0 && isPlatformPayment && (
                <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 6, borderTopWidth: 1, borderTopColor: "#E5E7EB", paddingTop: 6 }}>
                  <Text style={{ fontSize: 13, fontWeight: "600", color: "#1F192F" }}>Total Required Amount:</Text>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: "#1F192F" }}>{formatCurrency(totalRequired)}</Text>
                </View>
              )}

              <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 6 }}>
                <Text style={{ fontSize: 13, color: "#6B7280" }}>Amount in Wallet:</Text>
                <Text style={{ fontSize: 14, fontWeight: "700", color: "#6B21A8" }}>
                  {walletLoading ? "Loading..." : formatCurrency(availableBalance)}
                </Text>
              </View>

              <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 12 }}>
                <Text style={{ fontSize: 13, color: "#6B7280" }}>
                  {isPlatformPayment ? "Remaining Amount to Add:" : "Remaining Penalty to Pay:"}
                </Text>
                <Text style={{ fontSize: 14, fontWeight: "700", color: isPlatformPayment && isInsufficient ? "#EF4444" : "#22C55E" }}>
                  {isPlatformPayment ? formatCurrency(remainingAmount) : (pendingPenalty > 0 && availableBalance < pendingPenalty ? formatCurrency(pendingPenalty) : "₹0 (Cash Payment)")}
                </Text>
              </View>

              {isPlatformPayment && isInsufficient && (
                <View style={{ backgroundColor: "#FEF2F2", padding: 12, borderRadius: 12, borderWidth: 1, borderColor: "#FCA5A5", marginBottom: 6 }}>
                  <Text style={{ fontSize: 12, color: "#991B1B", fontWeight: "600", marginBottom: 10 }}>
                    ⚠️ Insufficient wallet balance. You need at least {formatCurrency(remainingAmount)} more in your wallet to post this job{pendingPenalty > 0 ? ` (Job: ${formatCurrency(budgetNum)} + Penalty: ${formatCurrency(pendingPenalty)})` : ''}.
                  </Text>
                  <TouchableOpacity
                    style={{
                      backgroundColor: "#6B21A8",
                      borderRadius: 10,
                      paddingVertical: 10,
                      alignItems: "center",
                      flexDirection: "row",
                      justifyContent: "center",
                    }}
                    onPress={payShortfallAndPost}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="card-outline" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 14 }}>
                      Pay and Post Job
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {isPlatformPayment && !isInsufficient && (
                <View style={{ backgroundColor: "#F0FDF4", padding: 10, borderRadius: 10, borderWidth: 1, borderColor: "#86EFAC" }}>
                  <Text style={{ fontSize: 12, color: "#166534", fontWeight: "600", textAlign: "center" }}>
                    ✓ Sufficient wallet balance available to fund this job{pendingPenalty > 0 ? ` (includes ${formatCurrency(pendingPenalty)} cancellation penalty)` : ''}.
                  </Text>
                </View>
              )}

              {!isPlatformPayment && (
                <View style={{ backgroundColor: "#F3F4F6", padding: 10, borderRadius: 10 }}>
                  <Text style={{ fontSize: 12, color: "#4B5563", fontWeight: "600", textAlign: "center" }}>
                    {pendingPenalty > 0 && availableBalance >= pendingPenalty
                      ? `ℹ Outstanding penalty of ${formatCurrency(pendingPenalty)} will be auto-deducted from your wallet upon posting.`
                      : pendingPenalty > 0
                      ? `ℹ Outstanding penalty of ${formatCurrency(pendingPenalty)} will be added to your cash payment to the freelancer.`
                      : "ℹ Cash Payment selected. Wallet lock not required."}
                  </Text>
                </View>
              )}
            </View>
          </View>
        )}

        {/* Dynamic Action Controls for Complete Booking Flow */}
        <View style={styles.actionsContainer}>
          {loading && <ActivityIndicator size="large" color="#6B21A8" style={{ marginBottom: 12 }} />}

          {/* Physical Service Flow Buttons */}
          {!isRemote && (currentJob.jobStatus === "CONFIRMED" || currentJob.jobStatus === "IN_PROGRESS") && !isClient && (
            <TouchableOpacity
              style={styles.primaryConfirmButton}
              onPress={() => handlePhysicalProgress("TRAVELLING")}
              activeOpacity={0.8}
            >
              <Ionicons name="navigate-outline" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.primaryConfirmButtonText}>I'm On My Way</Text>
            </TouchableOpacity>
          )}

          {!isRemote && currentJob.jobStatus === "FREELANCER_TRAVELLING" && !isClient && (
            <TouchableOpacity
              style={styles.primaryConfirmButton}
              onPress={() => handlePhysicalProgress("ARRIVED")}
              activeOpacity={0.8}
            >
              <Ionicons name="location-outline" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.primaryConfirmButtonText}>Arrived at Location</Text>
            </TouchableOpacity>
          )}

          {!isRemote && currentJob.jobStatus === "ARRIVED" && !isClient && (
            <TouchableOpacity
              style={styles.primaryConfirmButton}
              onPress={() => handlePhysicalProgress("REQUEST_OTP")}
              activeOpacity={0.8}
            >
              <Ionicons name="key-outline" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.primaryConfirmButtonText}>Request OTP from Client</Text>
            </TouchableOpacity>
          )}

          {!isRemote && currentJob.jobStatus === "ARRIVED" && isClient && (
            <View style={{ marginBottom: 14, backgroundColor: "#FFF8E7", padding: 12, borderRadius: 12, borderWidth: 1, borderColor: "#FCD34D" }}>
              <Text style={{ fontSize: 12, color: "#92400E", fontWeight: "600", marginBottom: 6 }}>
                ⚠️ Important: Only share the OTP after the Freelancer has physically arrived at your location. Never share this OTP before the Freelancer arrives.
              </Text>
              {currentJob.otpCode ? (
                <View style={{ backgroundColor: "#FFFFFF", borderRadius: 10, padding: 12, alignItems: "center", marginTop: 6, borderWidth: 1, borderColor: "#E5E7EB" }}>
                  <Text style={{ fontSize: 11, color: "#6B7280", marginBottom: 4 }}>Your OTP Code</Text>
                  <Text style={{ fontSize: 24, fontWeight: "800", color: "#6B21A8", letterSpacing: 6 }}>
                    {currentJob.otpCode}
                  </Text>
                </View>
              ) : (
                <Text style={{ fontSize: 12, color: "#78716C", marginTop: 4 }}>
                  Waiting for freelancer to request OTP...
                </Text>
              )}
            </View>
          )}

          {!isRemote && currentJob.jobStatus === "ARRIVED" && !isClient && (
            <View style={{ flexDirection: "row", gap: 10, marginBottom: 12 }}>
              <TextInput
                style={{ flex: 1, borderWidth: 1, borderColor: "#DDD", borderRadius: 10, paddingHorizontal: 12, fontSize: 16 }}
                placeholder="Enter 6-digit OTP"
                keyboardType="number-pad"
                value={otpInput}
                onChangeText={setOtpInput}
              />
              <TouchableOpacity
                style={{ backgroundColor: "#22C55E", paddingHorizontal: 16, borderRadius: 10, justifyContent: "center" }}
                onPress={() => handlePhysicalProgress("VERIFY_OTP", otpInput)}
              >
                <Text style={{ color: "#FFF", fontWeight: "700" }}>Verify</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Post-OTP Emergency Cancellation Window (5 min after OTP verify) */}
          {!isRemote && currentJob.jobStatus === "JOB_STARTED" && currentJob.postOtpCancellationWindowExpiresAt && (
            (() => {
              const expiresAt = new Date(currentJob.postOtpCancellationWindowExpiresAt);
              const now = new Date();
              if (now < expiresAt) {
                return (
                  <View style={{ backgroundColor: "#FEF3C7", padding: 12, borderRadius: 12, marginBottom: 14, borderWidth: 1, borderColor: "#FCD34D" }}>
                    <Text style={{ fontSize: 12, color: "#92400E", fontWeight: "600", marginBottom: 6 }}>
                      Emergency Cancellation Window Active
                    </Text>
                    <Text style={{ fontSize: 11, color: "#78716C", marginBottom: 8 }}>
                      Either party may cancel without penalty within 5 minutes of OTP verification.
                    </Text>
                    <TouchableOpacity
                      style={{ backgroundColor: "#EF4444", paddingVertical: 8, borderRadius: 8, alignItems: "center" }}
                      onPress={() => setEmergencyModalVisible(true)}
                    >
                      <Text style={{ color: "#FFF", fontWeight: "700", fontSize: 13 }}>Cancel Job (No Penalty)</Text>
                    </TouchableOpacity>
                  </View>
                );
              }
              return null;
            })()
          )}

          {/* Dispute Button - available after emergency window expires and work is in progress */}
          {!isRemote && ["JOB_STARTED", "IN_PROGRESS", "TRAVELLING", "ARRIVED"].includes(currentJob.jobStatus) && (
            <TouchableOpacity
              style={[styles.secondaryCancelButton, { marginBottom: 10 }]}
              onPress={() => {
                setSelectedDisputeChip("Work not completed as agreed");
                setDisputeReasonText("Work not completed as agreed");
                setDisputeModalVisible(true);
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="flag-outline" size={18} color="#EF4444" style={{ marginRight: 8 }} />
              <Text style={[styles.secondaryCancelButtonText, { color: "#EF4444" }]}>Raise Dispute</Text>
            </TouchableOpacity>
          )}

          {/* Client: Confirm Work Completed (on-site, after OTP verified) */}
          {!isRemote && isPlatformPayment && isClient && currentJob.jobStatus === "JOB_STARTED" && (
            <TouchableOpacity
              style={styles.primaryConfirmButton}
              onPress={() => {
                Alert.alert("Confirm Completion", "Confirm that the freelancer has completed the work?", [
                  { text: "No", style: "cancel" },
                  { text: "Yes, Work Done", onPress: () => handlePhysicalProgress("CONFIRM_WORK_COMPLETED") },
                ]);
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="checkmark-done-circle" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.primaryConfirmButtonText}>Confirm Work Completed</Text>
            </TouchableOpacity>
          )}

          {/* Scope Mismatch Price Change Request */}
          {/* Remote: additional work is requested after a submission or while a revision is pending (server enforces the rules) */}
          {!isClient && ["CONFIRMED", "ARRIVED", "JOB_STARTED", "REVISION_REQUESTED", "WORK_SUBMITTED"].includes(currentJob.jobStatus) && (
            <TouchableOpacity
              style={[styles.secondaryCancelButton, { marginBottom: 10 }]}
              onPress={() => setPriceModalVisible(true)}
              activeOpacity={0.8}
            >
              <Ionicons name="pricetag-outline" size={18} color="#6B21A8" style={{ marginRight: 8 }} />
              <Text style={styles.secondaryCancelButtonText}>Request Price Change (Scope Mismatch)</Text>
            </TouchableOpacity>
          )}

          {/* Pending Scope Price Change Notification for Client */}
          {currentJob.priceChangeRequested && isClient && (
            <View style={{ backgroundColor: "#EFF6FF", padding: 12, borderRadius: 12, marginBottom: 14 }}>
              <Text style={{ fontSize: 14, fontWeight: "700", color: "#1D4ED8", marginBottom: 4 }}>
                Price Change Requested: ₹{currentJob.priceChangeRequested}
              </Text>
              <Text style={{ fontSize: 12, color: "#374151", marginBottom: 8 }}>
                Reason: {currentJob.priceChangeReason}
              </Text>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: "#22C55E", paddingVertical: 10, borderRadius: 8, alignItems: "center" }}
                  onPress={() => handleRespondPriceChange(true)}
                >
                  <Text style={{ color: "#FFF", fontWeight: "700" }}>Accept New Price</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: "#EF4444", paddingVertical: 10, borderRadius: 8, alignItems: "center" }}
                  onPress={() => handleRespondPriceChange(false)}
                >
                  <Text style={{ color: "#FFF", fontWeight: "700" }}>Cancel Job (No Penalty)</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Work submission now happens ONLY through chat file attachments */}

          {/* Work Submitted Review Banner for Client */}
          {currentJob.jobStatus === "WORK_SUBMITTED" && isClient && (
            <View style={{ backgroundColor: "#F3E8FF", padding: 14, borderRadius: 12, marginBottom: 14 }}>
              <Text style={{ fontSize: 14, fontWeight: "700", color: "#6B21A8", marginBottom: 4 }}>
                Work Submitted for Review
              </Text>
              <Text style={{ fontSize: 12, color: "#4B5563", marginBottom: 10 }}>
                Please review the submitted work. If no response within 12 hours, the work will be automatically accepted according to BirdEarner completion policy.
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: "#22C55E", paddingVertical: 10, borderRadius: 8, alignItems: "center" }}
                  onPress={() => handleRespondWork("ACCEPT")}
                >
                  <Text style={{ color: "#FFF", fontWeight: "700" }}>Accept Work</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: "#6B21A8", paddingVertical: 10, borderRadius: 8, alignItems: "center" }}
                  onPress={() => handleRespondWork("REQUEST_REVISION", "Minor changes requested")}
                >
                  <Text style={{ color: "#FFF", fontWeight: "700" }}>Request Revisions</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {!currentJob.id && (
            <TouchableOpacity
              style={[
                styles.primaryConfirmButton,
                isPlatformPayment && isInsufficient && { backgroundColor: "#9CA3AF" },
              ]}
              onPress={handleSubmit}
              activeOpacity={0.8}
            >
              <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.primaryConfirmButtonText}>Confirm & Post Job</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.secondaryCancelButton}
            onPress={() => navigation.goBack()}
            activeOpacity={0.8}
          >
            <Ionicons name="arrow-back" size={18} color="#6B21A8" style={{ marginRight: 8 }} />
            <Text style={styles.secondaryCancelButtonText}>Go Back</Text>
          </TouchableOpacity>
        </View>

        {/* Modal for Scope Mismatch Price Change */}
        <EmergencyCancelReasonModal
          visible={emergencyModalVisible}
          role={isClient ? "CLIENT" : "FREELANCER"}
          submitting={loading}
          onClose={() => setEmergencyModalVisible(false)}
          onSubmit={(reason) => {
            setEmergencyModalVisible(false);
            handlePhysicalProgress("EMERGENCY_CANCEL", { reason });
          }}
        />

        <Modal visible={priceModalVisible} transparent animationType="slide">
          <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", padding: 20 }}>
            <View style={{ backgroundColor: "#FFF", borderRadius: 16, padding: 20 }}>
              <Text style={{ fontSize: 18, fontWeight: "700", color: "#1F192F", marginBottom: 12 }}>
                Request Price Change (Scope Mismatch)
              </Text>
              <TextInput
                style={{ borderWidth: 1, borderColor: "#DDD", borderRadius: 10, padding: 12, fontSize: 14, marginBottom: 12 }}
                placeholder="New total for the whole booking (₹)"
                placeholderTextColor="#94A3B8"
                keyboardType="numeric"
                value={requestedPrice}
                onChangeText={setRequestedPrice}
              />
              <TextInput
                style={{ borderWidth: 1, borderColor: "#DDD", borderRadius: 10, padding: 12, fontSize: 14, marginBottom: 16 }}
                placeholder="Describe the additional work and why it's needed"
                placeholderTextColor="#94A3B8"
                multiline
                numberOfLines={3}
                value={priceReason}
                onChangeText={setPriceReason}
              />
              <View style={{ flexDirection: "row", gap: 10 }}>
                <TouchableOpacity
                  style={{ flex: 1, paddingVertical: 12, borderWidth: 1, borderColor: "#DDD", borderRadius: 10, alignItems: "center" }}
                  onPress={() => setPriceModalVisible(false)}
                >
                  <Text style={{ color: "#666", fontWeight: "700" }}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, paddingVertical: 12, backgroundColor: "#6B21A8", borderRadius: 10, alignItems: "center" }}
                  onPress={handleRequestPriceChange}
                >
                  <Text style={{ color: "#FFF", fontWeight: "700" }}>Send Request</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Modal for Raise Dispute */}
        <Modal visible={disputeModalVisible} transparent animationType="slide">
          <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", padding: 20 }}>
            <View style={{ backgroundColor: "#FFF", borderRadius: 16, padding: 20 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <Ionicons name="alert-circle" size={24} color="#EF4444" />
                <Text style={{ fontSize: 18, fontWeight: "700", color: "#1F192F" }}>
                  Raise Dispute
                </Text>
              </View>
              <Text style={{ fontSize: 12, color: "#6B7280", marginBottom: 14 }}>
                Please select or explain why you are raising a dispute. Support will review your reason.
              </Text>

              <Text style={{ fontSize: 11, fontWeight: "700", color: "#4C1D95", marginBottom: 8, textTransform: "uppercase" }}>
                Select Reason:
              </Text>

              <KeyboardAwareScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {disputeReasonChips.map((chip, idx) => {
                    const isSelected = selectedDisputeChip === chip;
                    return (
                      <TouchableOpacity
                        key={idx}
                        onPress={() => {
                          setSelectedDisputeChip(chip);
                          if (chip !== "Other issue") {
                            setDisputeReasonText(chip);
                          } else {
                            setDisputeReasonText("");
                          }
                        }}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                          borderRadius: 20,
                          backgroundColor: isSelected ? "#FEE2E2" : "#F3F4F6",
                          borderWidth: 1,
                          borderColor: isSelected ? "#EF4444" : "#E5E7EB",
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: isSelected ? "700" : "500", color: isSelected ? "#991B1B" : "#374151" }}>
                          {chip}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </KeyboardAwareScrollView>

              <Text style={{ fontSize: 11, fontWeight: "700", color: "#4C1D95", marginBottom: 6, textTransform: "uppercase" }}>
                Additional Details / Explanation:
              </Text>
              <TextInput
                style={{ borderWidth: 1, borderColor: "#DDD", borderRadius: 10, padding: 12, fontSize: 14, minHeight: 80, textAlignVertical: "top", marginBottom: 16, color: "#1F192F" }}
                placeholder="Provide specific details about what happened..."
                placeholderTextColor="#9CA3AF"
                multiline
                numberOfLines={3}
                value={disputeReasonText}
                onChangeText={setDisputeReasonText}
              />

              <View style={{ flexDirection: "row", gap: 10 }}>
                <TouchableOpacity
                  style={{ flex: 1, paddingVertical: 12, borderWidth: 1, borderColor: "#DDD", borderRadius: 10, alignItems: "center" }}
                  onPress={() => setDisputeModalVisible(false)}
                >
                  <Text style={{ color: "#666", fontWeight: "700" }}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, paddingVertical: 12, backgroundColor: "#EF4444", borderRadius: 10, alignItems: "center" }}
                  onPress={handleConfirmRaiseDispute}
                >
                  <Text style={{ color: "#FFF", fontWeight: "700" }}>Submit Dispute</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
};

const getStyles = (currentTheme) => {
  const isDark = currentTheme.background === "#121212" || currentTheme.background === "#000000";
  const bg = currentTheme.background || "#FFFFFF";
  const cardBg = currentTheme.cardBackground || (isDark ? "#1E1E1E" : "#FFFFFF");
  const text = currentTheme.text || "#1F192F";
  const subText = currentTheme.subText || "#6B7280";
  const border = currentTheme.border || (isDark ? "#333333" : "#F0EBFF");
  const softPurple = isDark ? "rgba(123,44,255,0.2)" : "#F3E8FF";

  return StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: bg,
    },
    scrollView: {
      flex: 1,
      backgroundColor: bg,
    },
    scrollContent: {
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 80,
    },
    modalCloseButton: {
      position: "absolute",
      top: 50,
      left: 20,
      zIndex: 10,
      backgroundColor: "rgba(0,0,0,0.5)",
      borderRadius: 20,
      padding: 10,
    },
    topHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: cardBg,
      borderBottomWidth: 1,
      borderBottomColor: border,
    },
    headerIconButton: {
      padding: 6,
      borderRadius: 8,
    },
    headerTitleContainer: {
      alignItems: "center",
      flex: 1,
    },
    headerTitle: {
      fontSize: 18,
      fontWeight: "700",
      color: text,
    },
    headerSubtitle: {
      fontSize: 12,
      color: subText,
      marginTop: 2,
    },
    modeBadgeContainer: {
      alignItems: "center",
      marginVertical: 14,
    },
    modeBadge: {
      backgroundColor: "#6B21A8",
      paddingHorizontal: 18,
      paddingVertical: 6,
      borderRadius: 20,
      flexDirection: "row",
      alignItems: "center",
    },
    modeBadgeText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontWeight: "600",
    },
    card: {
      backgroundColor: cardBg,
      borderRadius: 16,
      padding: 14,
      marginBottom: 12,
      borderWidth: 1,
      borderColor: border,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: isDark ? 0.2 : 0.03,
      shadowRadius: 6,
      elevation: 1,
    },
    cardHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 8,
    },
    iconCircle: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: softPurple,
      justifyContent: "center",
      alignItems: "center",
    },
    cardHeaderTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: text,
      marginLeft: 10,
    },
    cardContentPadding: {
      paddingLeft: 42,
    },
    clientNameText: {
      fontSize: 15,
      fontWeight: "700",
      color: text,
      marginBottom: 2,
    },
    clientMetaText: {
      fontSize: 12,
      color: subText,
      marginBottom: 4,
    },
    locationPinRow: {
      flexDirection: "row",
      alignItems: "center",
    },
    companyNameText: {
      fontSize: 12,
      color: subText,
    },
    jobTitleText: {
      fontSize: 16,
      fontWeight: "700",
      color: text,
      marginBottom: 6,
    },
    jobDescriptionBodyText: {
      fontSize: 13,
      color: isDark ? "#D1D5DB" : "#374151",
      lineHeight: 19,
    },
    skillsContainer: {
      marginTop: 8,
      flexDirection: "row",
      flexWrap: "wrap",
    },
    skillsLabel: {
      fontSize: 12,
      fontWeight: "700",
      color: isDark ? "#C084FC" : "#6B21A8",
      marginRight: 4,
    },
    skillsText: {
      fontSize: 12,
      color: subText,
    },
    paymentMethodRow: {
      flexDirection: "row",
      alignItems: "center",
    },
    paymentIconSquare: {
      width: 34,
      height: 34,
      borderRadius: 10,
      backgroundColor: softPurple,
      justifyContent: "center",
      alignItems: "center",
    },
    paymentTextCol: {
      marginLeft: 10,
      flex: 1,
    },
    paymentTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: text,
    },
    paymentSubtitle: {
      fontSize: 11,
      color: subText,
      marginTop: 2,
    },
    gridRow: {
      flexDirection: "row",
      justifyContent: "space-between",
    },
    gridCard: {
      flex: 1,
      marginHorizontal: 4,
      padding: 12,
    },
    gridCardHeader: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 8,
    },
    smallIconCircle: {
      width: 26,
      height: 26,
      borderRadius: 13,
      backgroundColor: softPurple,
      justifyContent: "center",
      alignItems: "center",
    },
    rupeeIconSymbol: {
      fontSize: 13,
      fontWeight: "700",
      color: isDark ? "#C084FC" : "#6B21A8",
    },
    gridCardLabel: {
      fontSize: 13,
      fontWeight: "700",
      color: text,
      marginLeft: 8,
    },
    gridCardValue: {
      fontSize: 14,
      fontWeight: "700",
      color: isDark ? "#F3F4F6" : "#111827",
      marginTop: 2,
    },
    gridCardSubtext: {
      fontSize: 11,
      color: subText,
      marginTop: 2,
    },
    attachmentsRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    attachmentsLeft: {
      flexDirection: "row",
      alignItems: "center",
    },
    attachmentsTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: isDark ? "#C084FC" : "#6B21A8",
    },
    attachmentsSubtext: {
      fontSize: 11,
      color: subText,
      marginTop: 2,
    },
    statusCardRow: {
      flexDirection: "row",
      alignItems: "center",
    },
    statusContentCol: {
      marginLeft: 10,
      flex: 1,
    },
    statusLabelText: {
      fontSize: 14,
      fontWeight: "700",
      color: text,
      marginBottom: 4,
    },
    statusBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
    },
    statusPill: {
      backgroundColor: isDark ? "rgba(34,197,94,0.2)" : "#DCFCE7",
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 6,
      marginRight: 8,
    },
    statusPillText: {
      fontSize: 11,
      fontWeight: "700",
      color: isDark ? "#4ADE80" : "#166534",
    },
    statusNoticeText: {
      fontSize: 11,
      color: subText,
    },
    actionsContainer: {
      marginTop: 16,
      marginBottom: 40,
    },
    primaryConfirmButton: {
      backgroundColor: "#008744",
      borderRadius: 12,
      paddingVertical: 14,
      flexDirection: "row",
      justifyContent: "center",
      alignItems: "center",
      marginBottom: 12,
    },
    primaryConfirmButtonText: {
      color: "#FFFFFF",
      fontSize: 16,
      fontWeight: "700",
    },
    secondaryCancelButton: {
      backgroundColor: cardBg,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: border,
      paddingVertical: 14,
      flexDirection: "row",
      justifyContent: "center",
      alignItems: "center",
    },
    secondaryCancelButtonText: {
      color: isDark ? "#C084FC" : "#6B21A8",
      fontSize: 16,
      fontWeight: "700",
    },
  });
};

export default JobDetailsScreen;
