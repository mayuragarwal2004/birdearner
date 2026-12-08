import { KeyboardAvoidingView as KeyboardControllerAvoidingView } from "react-native-keyboard-controller";
import React, { useState, useEffect, useCallback } from "react";
import { View, StyleSheet, FlatList, Text, TouchableOpacity, Modal, Alert, Platform, Keyboard } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import Toast from "react-native-toast-message";
import * as DocumentPicker from 'expo-document-picker';
import { useTheme } from "../context/ThemeContext";
import { useKeyboard } from "../context/KeyboardContext";
import DeadlineTimer from "../components/DeadlineTimer";
import MessageItem from "../components/MessageItem";
import ChatHeader from "../components/chat/ChatHeader";
import ChatInput from "../components/chat/ChatInput";
import ClientActions from "../components/chat/client/ClientActions";
import WarningModal from "../components/chat/client/WarningModal";
import CancelJobModal from "../components/chat/client/CancelJobModal";
import ReportModal from "../components/chat/ReportModal";
import DisputeModal from "../components/chat/DisputeModal";
import ReviewFormModal from "../components/chat/ReviewFormModal";
import NegotiationPanel from "../components/chat/NegotiationPanel";
import OnSiteOtpModal from "../components/chat/OnSiteOtpModal";
import SafeSpinner from "../components/SafeSpinner";
import { useChatData } from "../hooks/useChatSWR";
import { useAuth } from "../context/NewAuthContext";
import ApiService from "../lib/apiService";
import { payAmountToWallet } from "../lib/walletTopUp";
import { useOfferConfirmation } from "../hooks/offerConfirmation";
import OfferUpdatedModal from "../components/chat/OfferUpdatedModal";
import { getWhatsAppDateHeader, isDifferentCalendarDay } from "../utils/dateUtils";

// Existing Remote/On-site detection expression (same as handleRequestCompletion/cancel checks)
const isOnSiteJobType = (job) => {
  const pType = (job?.projectType || job?.jobType || '').toLowerCase();
  return pType === 'on-site' || (pType !== 'remote' && job?.location?.toLowerCase() !== 'remote');
};

const getStyles = (currentTheme, isKeyboardVisible) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: currentTheme.background || "#F1F5F9",
      paddingBottom: 0,
      position: 'relative',
    },
    dateHeaderContainer: {
      alignItems: 'center',
      justifyContent: 'center',
      marginVertical: 10,
      width: '100%',
    },
    dateHeaderBadge: {
      backgroundColor: currentTheme.isDark ? '#2D2D3F' : '#E2E8F0',
      paddingHorizontal: 12,
      paddingVertical: 4,
      borderRadius: 12,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 2,
      elevation: 1,
    },
    dateHeaderText: {
      fontSize: 11,
      fontWeight: '600',
      color: currentTheme.isDark ? '#94A3B8' : '#64748B',
      textAlign: 'center',
    },
    negotiationBarTrigger: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: currentTheme.surface || '#F3EAFF',
      borderWidth: 1,
      borderColor: currentTheme.border || '#E9D5FF',
      borderRadius: 10,
      marginHorizontal: 16,
      marginTop: 4,
      marginBottom: 2,
      paddingHorizontal: 12,
      paddingVertical: 6,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 2,
      elevation: 1,
    },
    negotiationBarLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    negotiationBarTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: currentTheme.text || '#4C0183',
    },
    negotiationBarRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    negotiationBarSubtitle: {
      fontSize: 12,
      fontWeight: '600',
      color: '#7B2CFF',
    },
    drawerOverlay: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      zIndex: 1000,
      flexDirection: 'row',
    },
    drawerBackdrop: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      backgroundColor: 'rgba(0,0,0,0.5)',
    },
    drawerContainer: {
      width: '65%',
      height: '100%',
      backgroundColor: currentTheme.surface || '#FFFFFF',
      zIndex: 1001,
      shadowColor: '#000',
      shadowOffset: { width: 4, height: 0 },
      shadowOpacity: 0.3,
      shadowRadius: 8,
      elevation: 10,
      position: 'relative',
    },
    drawerToggleHandle: {
      position: 'absolute',
      top: 16,
      right: -28,
      width: 28,
      height: 40,
      backgroundColor: currentTheme.isDark ? '#3A2A55' : '#4C0183',
      borderTopRightRadius: 20,
      borderBottomRightRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 2, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 4,
      elevation: 6,
      zIndex: 1002,
    },
    floatingSideToggle: {
      position: 'absolute',
      top: '50%',
      transform: [{ translateY: -24 }],
      left: 0,
      width: 30,
      height: 48,
      backgroundColor: currentTheme.isDark ? '#3A2A55' : '#6D28D9',
      borderTopRightRadius: 24,
      borderBottomRightRadius: 24,
      borderTopLeftRadius: 0,
      borderBottomLeftRadius: 0,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 2, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 4,
      elevation: 6,
      zIndex: 999,
    },
    deadlineContainer: {
      alignItems: "stretch",
      width: "100%",
      marginVertical: 2,
      paddingLeft: 38,
      paddingRight: 16,
    },
    deadline: {
      fontSize: 14,
      fontWeight: "600",
      color: currentTheme.text || "#1E293B",
      paddingTop: 4,
      textAlign: "center",
      letterSpacing: 0.3,
    },
    deadlineTimerContainer: {
      width: "100%",
      flexDirection: "row",
      justifyContent: "center",
      alignItems: "center",
      marginVertical: 2,
      backgroundColor: currentTheme.surface || "#FFFFFF",
      borderRadius: 10,
      paddingVertical: 4,
      paddingHorizontal: 8,
      shadowColor: "#000",
      shadowOffset: {
        width: 0,
        height: 1,
      },
      shadowOpacity: 0.05,
      shadowRadius: 4,
      elevation: 2,
    },
    timeContainer: {
      flexDirection: "row",
      alignItems: "stretch",
      gap: 4,
      width: "100%",
    },
    timeBox: {
      flex: 1,
      minWidth: 0,
      paddingHorizontal: 2,
      paddingVertical: 3,
      backgroundColor: currentTheme.primary || "#3B82F6",
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 6,
      overflow: "hidden",
    },
    timeText: {
      fontSize: 13,
      fontWeight: "700",
      color: "#FFFFFF",
      textAlign: "center",
    },
    unitText: {
      fontSize: 9,
      fontWeight: "600",
      color: "#FFFFFF",
      textAlign: "center",
      marginTop: 0,
      opacity: 0.9,
    },
    timeBoxCon: {
      alignItems: "center",
      flexDirection: "column",
      gap: 16,
      backgroundColor: currentTheme.surface || "#FFFFFF",
      borderRadius: 20,
      padding: 20,
      shadowColor: "#000",
      shadowOffset: {
        width: 0,
        height: 4,
      },
      shadowOpacity: 0.1,
      shadowRadius: 12,
      elevation: 6,
    },
    applyButtonText: {
      color: "#FFFFFF",
      fontWeight: "700",
      fontSize: 16,
      letterSpacing: 0.5,
    },
    conColor: {
      backgroundColor: "#10B981",
      paddingHorizontal: 24,
      borderRadius: 16,
      alignItems: "center",
      paddingVertical: 16,
      shadowColor: "#10B981",
      shadowOffset: {
        width: 0,
        height: 4,
      },
      shadowOpacity: 0.3,
      shadowRadius: 8,
      elevation: 6,
      minWidth: 200,
    },
    conColorc: {
      paddingHorizontal: 20,
      paddingVertical: 12,
      backgroundColor: "#10B981",
      borderRadius: 12,
      alignItems: "center",
      marginBottom: 8,
      shadowColor: "#10B981",
      shadowOffset: {
        width: 0,
        height: 2,
      },
      shadowOpacity: 0.2,
      shadowRadius: 4,
      elevation: 3,
    },
    completedText: {
      color: "#FFFFFF",
      fontSize: 16,
      fontWeight: "600",
      letterSpacing: 0.5,
    },
    penaltyText: {
      backgroundColor: "#EF4444",
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 12,
      alignItems: "center",
      marginBottom: 12,
      shadowColor: "#EF4444",
      shadowOffset: {
        width: 0,
        height: 2,
      },
      shadowOpacity: 0.3,
      shadowRadius: 4,
      elevation: 4,
    },
    penaltyTextContent: {
      color: "#FFFFFF",
      fontSize: 14,
      fontWeight: "600",
      letterSpacing: 0.3,
    },
    chatList: {
      flex: 1,
      backgroundColor: currentTheme.surface || "#FFFFFF",
      marginHorizontal: 16,
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      shadowColor: "#000",
      shadowOffset: {
        width: 0,
        height: 1,
      },
      shadowOpacity: 0.05,
      shadowRadius: 8,
      elevation: 2,
    },
    chatListContainer: {
      padding: 16,
      paddingBottom: 20,
    },
    chatWarning: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: "#FEF3C7",
      marginHorizontal: 16,
      marginTop: 2,
      marginBottom: 2,
      borderRadius: 6,
      paddingVertical: 4,
      paddingHorizontal: 10,
      borderWidth: 1,
      borderColor: "#FCD34D",
    },
    chatWarningText: {
      fontSize: 10,
      color: "#92400E",
      flex: 1,
      lineHeight: 13,
    },
    blockedBanner: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "#FEF2F2",
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderTopWidth: 1,
      borderColor: "#FCA5A5",
    },
    blockedBannerText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#DC2626",
    textAlign: "center",
    },
    watermarkBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginHorizontal: 12,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: currentTheme.isDark ? "#3A2A55" : "#E4D8FF",
    backgroundColor: currentTheme.isDark ? "#241A38" : "#F5F0FF",
    },
    watermarkBannerIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: currentTheme.isDark ? "#31244E" : "#E9DEFF",
    },
    watermarkBannerBody: {
    flex: 1,
    },
    watermarkBannerTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: currentTheme.isDark ? "#CBB6FF" : "#4C0183",
    },
    watermarkBannerSub: {
    fontSize: 12.5,
    color: currentTheme.isDark ? "#9C8FB8" : "#6B6480",
    marginTop: 2,
    },
    limit: {
      backgroundColor: currentTheme.surface || "#FFFFFF",
      marginHorizontal: 16,
      borderRadius: 10,
      paddingVertical: 6,
      paddingHorizontal: 12,
      marginVertical: 2,
      borderWidth: 1,
      borderColor: currentTheme.border || "#E2E8F0",
      shadowColor: "#000",
      shadowOffset: {
        width: 0,
        height: 1,
      },
      shadowOpacity: 0.03,
      shadowRadius: 2,
      elevation: 1,
    },
    limitchar: {
      color: currentTheme.text || "#475569",
      textAlign: "center",
      fontSize: 12,
      fontWeight: "700",
      marginBottom: 1,
    },
    limitvar: {
      color: currentTheme.subText || "#64748B",
      textAlign: "center",
      fontSize: 11,
      fontWeight: "500",
      marginBottom: 1,
    },
    limitInfo: {
      color: currentTheme.subText || "#64748B",
      textAlign: "center",
      fontSize: 10,
      marginTop: 2,
      fontStyle: 'italic',
    },
    limitWarn: {
      color: "#EF4444",
      textAlign: "center",
      fontSize: 12,
      marginTop: 6,
      fontWeight: '600',
    },
    assignedBanner: {
      backgroundColor: "#DBEAFE",
      padding: 16,
      marginHorizontal: 16,
      marginVertical: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: "#93C5FD",
      shadowColor: "#3B82F6",
      shadowOffset: {
        width: 0,
        height: 2,
      },
      shadowOpacity: 0.1,
      shadowRadius: 4,
      elevation: 2,
    },
    assignedText: {
      color: "#1E40AF",
      textAlign: "center",
      fontSize: 15,
      fontWeight: "600",
      letterSpacing: 0.3,
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.6)',
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 20,
    },
    modalContent: {
      backgroundColor: currentTheme.surface || '#FFFFFF',
      borderRadius: 24,
      padding: 32,
      alignItems: 'center',
      shadowColor: '#000',
      shadowOffset: {
        width: 0,
        height: 8,
      },
      shadowOpacity: 0.15,
      shadowRadius: 24,
      elevation: 8,
      borderWidth: 1,
      borderColor: currentTheme.border || '#F1F5F9',
      maxWidth: '100%',
      width: '100%',
    },
    modalTitle: {
      fontSize: 24,
      fontWeight: '700',
      color: currentTheme.text || '#1E293B',
      marginBottom: 16,
      textAlign: 'center',
      letterSpacing: 0.3,
    },
    modalMessage: {
      fontSize: 16,
      color: currentTheme.subText || '#475569',
      textAlign: 'center',
      lineHeight: 24,
      marginBottom: 32,
      paddingHorizontal: 8,
    },
    modalButtons: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      width: '100%',
      gap: 12,
    },
    modalButton: {
      flex: 1,
      paddingVertical: 16,
      paddingHorizontal: 24,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000',
      shadowOffset: {
        width: 0,
        height: 2,
      },
      shadowOpacity: 0.1,
      shadowRadius: 4,
      elevation: 2,
    },
    cancelButton: {
      backgroundColor: currentTheme.surface || '#F8FAFC',
      borderWidth: 2,
      borderColor: currentTheme.border || '#E2E8F0',
    },
    confirmButton: {
      backgroundColor: currentTheme.primary || '#3B82F6',
      shadowColor: currentTheme.primary || '#3B82F6',
      shadowOpacity: 0.3,
    },
    cancelButtonText: {
      color: currentTheme.text || '#475569',
      fontWeight: '600',
      fontSize: 16,
      textAlign: 'center',
    },
    confirmButtonText: {
      color: '#FFFFFF',
      fontWeight: '700',
      fontSize: 16,
      textAlign: 'center',
      letterSpacing: 0.5,
    },
  });

const ClientChat = ({ route, navigation }) => {
  const { userData } = useAuth();
  const { theme, themeStyles } = useTheme();
  const { isKeyboardVisible } = useKeyboard();
  const currentTheme = themeStyles[theme];
  const isDark = theme === "dark" || Boolean(currentTheme?.isDark);

  const styles = getStyles(currentTheme, isKeyboardVisible);

  // Local state for UI interactions
  const [modalVisible, setModalVisible] = useState(false);
  const [cancelModalVisible, setCancelModalVisible] = useState(false);
  const [withinGraceWindow, setWithinGraceWindow] = useState(false);
  const [disputeModalVisible, setDisputeModalVisible] = useState(false);
  const [showConfirmationModal, setShowConfirmationModal] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [isNegotiationOpen, setIsNegotiationOpen] = useState(false);
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [selectedReportReason, setSelectedReportReason] = useState(null);
  const [submittingReport, setSubmittingReport] = useState(false);
  const [filesInfo, setFilesInfo] = useState([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [sending, setSending] = useState(false);
  const [currentInputLength, setCurrentInputLength] = useState(0);


  // Review Modal State
  const [reviewModalVisible, setReviewModalVisible] = useState(false);
  const [reviewMessageId, setReviewMessageId] = useState(null);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [submittingProjComp, setSubmittingProjComp] = useState(false);

  const api = ApiService;

  // SWR data hooks
  const {
    messages,
    thread,
    job,
    chatStatus,
    jobStatus,
    characterLimit,
    charactersUsed,
    charactersRemaining,
    otherCharactersUsed,
    otherCharactersRemaining,
    clientOffer,
    freelancerOffer,
    agreedAmount,
    clientDays,
    freelancerDays,
    agreedDays,
    isNegotiable,
    updateOffer,
    isLoading,
    sendMessage,
    handleRequestCompletion: swrHandleRequestCompletion,
    handleJobCancel: swrHandleJobCancel,
    mutateMessages,
    mutateJob,
    mutateThread,
  } = useChatData("client", route.params);

  // Offer confirmation: latest offer and each party's confirmation of it
  const negotiationThreadId = route.params.threadId || thread?.id;
  const offerState = useOfferConfirmation(negotiationThreadId);
  const [dismissedOfferId, setDismissedOfferId] = useState(null);
  // Offer the user answered with Suggest Changes: no popup or button for it (a new offer from the other side resets this)
  const [suggestedOfferId, setSuggestedOfferId] = useState(null);
  const [offerPopupBusy, setOfferPopupBusy] = useState(false);
  // The popup is for the party that did not make the latest offer, until they confirm or reopen negotiation
  // No offer popup once a freelancer is assigned to the job
  const showOfferPopup =
    !job?.assignedFreelancerId &&
    Boolean(offerState.latest) &&
    offerState.latest.senderType !== "CLIENT" &&
    !offerState.clientConfirmed &&
    dismissedOfferId !== offerState.latest.id;

  // An offer from the freelancer that the client has not answered yet (accepting or suggesting changes answers it)
  const hasUnansweredOffer =
    !job?.assignedFreelancerId &&
    Boolean(offerState.latest) &&
    offerState.latest.senderType !== "CLIENT" &&
    !offerState.clientConfirmed &&
    suggestedOfferId !== offerState.latest.id;

  const confirmLatestOffer = async () => {
    if (!offerState.latest || !negotiationThreadId) return;
    setOfferPopupBusy(true);
    try {
      const res = await ApiService.confirmNegotiationOffer(
        negotiationThreadId,
        parseFloat(offerState.latest.amount),
        offerState.latest.days ?? null
      );
      if (res && res.success === false) throw new Error(res.message || "Could not confirm the offer");
      Toast.show({ type: "success", text1: "Offer confirmed" });
    } catch (err) {
      const message = err?.message || "";
      if (message.toLowerCase().includes("offer mismatch")) {
        Toast.show({ type: "error", text1: "Offer mismatch", text2: "Please review the latest offer and negotiate again." });
      } else {
        Alert.alert("Error", message || "Could not confirm the offer.");
      }
    } finally {
      setOfferPopupBusy(false);
      offerState.refresh();
    }
  };

  useFocusEffect(
    useCallback(() => {
      mutateJob?.();
      mutateMessages?.();
      mutateThread?.();
    }, [mutateJob, mutateMessages, mutateThread])
  );

  const sortedChatMessages = React.useMemo(() => {
    if (!messages || messages.length === 0) return [];
    return [...messages].sort((a, b) => {
      // Review request prompt must always render at the very last (bottom):
      // completion inserts it with the same ms timestamp as system
      // notifications, so time alone can leave it mid-list.
      const aReview = a.messageType === "review_request" ? 1 : 0;
      const bReview = b.messageType === "review_request" ? 1 : 0;
      if (aReview !== bReview) return bReview - aReview;
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeB - timeA;
    });
  }, [messages]);

  // Safety guard for when user logs out but screen is still in transition/stack
  if (!userData) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: currentTheme?.background || "#FFFFFF", justifyContent: "center", alignItems: "center" }}>
        <SafeSpinner size={36} color="#6B21A8" />
      </SafeAreaView>
    );
  }

  console.log({ messages });


  const handleViewProfile = () => {
    const f = route.params.freelancer;
    const userId = f?.user?.id || f?.userId || f?.id;
    if (userId) {
      navigation.navigate("ProfileScreen", { userId });
    }
  };

  const handleMenuAction = (action) => {
    switch (action) {
      case "Negotiation & Offers":
      case "Negotiation":
        setIsNegotiationOpen(true);
        break;
      case "View Profile":
        handleViewProfile();
        break;
      case "Block":
        handleBlock();
        break;
      case "Report":
        setReportModalVisible(true);
        break;
      case "Cancel Job": {
        const confirmedTs = job?.confirmedAt ? new Date(job.confirmedAt).getTime() : 0;
        setWithinGraceWindow(confirmedTs > 0 && Date.now() - confirmedTs <= 5 * 60 * 1000);
        setCancelModalVisible(true);
        break;
      }
      case "Report No Submission":
        Alert.alert(
          "Report Freelancer — Work Not Submitted",
          "The work deadline and 12-hour grace period have passed with no submission from the freelancer.\n\n• You get a full refund\n• Freelancer gets a 2% penalty, +1 strike and a 1-day cooldown\n• The job will be cancelled permanently\n\nThis action cannot be undone.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Report", style: "destructive", onPress: handleReportNoSubmission },
          ]
        );
        break;
      case "Raise Dispute":
        setDisputeModalVisible(true);
        break;
      case "Mark Project Completed":
        Alert.alert(
          "Mark Project as Completed?",
          "The work has been accepted and payment has been processed. Marking the project as completed will finalize this booking so you can leave a review.\n\nAre you sure?",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Complete Project", onPress: handleConfirmProjComp },
          ]
        );
        break;
      case "Request Project Completion":
        handleRequestCompletion();
        break;
      case "Write Review":
        handleReviewPressManual();
        break;
      default:
        break;
    }
    setShowMenu(false);
  };

  // File picking functionality - Upload to Cloudinary (supports multiple files)
  // withWatermark === true only from the "Attach files with watermark" banner; the attach icon sends originals
  const handleFilePick = async (withWatermark) => {
    const useWatermark = withWatermark === true;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/*', 'video/*', 'application/*'],
        multiple: true,
        // Copy to cache so RN gets a plain file:// URI — content:// URIs make
        // Android fetch fail the multipart upload with "Network request failed".
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) return;

      setIsUploading(true);
      setUploadProgress(0);
      console.log(`[Upload] picked ${result.assets.length} file(s), watermark=${useWatermark}`);

      try {
        const newUploadedFiles = [];
        const totalFiles = result.assets.length;

        for (let i = 0; i < totalFiles; i++) {
          const file = result.assets[i];
          const fileUploadStart = Date.now();
          console.log(`[Upload] ${i + 1}/${totalFiles} ${file.name} size=${file.size} type=${file.mimeType} uri=${String(file.uri).slice(0, 80)}`);
          const formData = new FormData();
          formData.append('file', {
            uri: file.uri,
            name: file.name,
            type: file.mimeType || 'application/octet-stream',
          });
          formData.append('watermark', useWatermark ? 'true' : 'false');

          const response = await api.makeRequest(
            '/chats/upload-chat-document',
            {
              method: 'POST',
              body: formData,
            }
          );

          if (response.success) {
            newUploadedFiles.push({
              name: file.name,
              url: response.secure_url,
              cloudinaryPublicId: response.cloudinaryPublicId,
              originalUrl: response.original_secure_url,
              originalCloudinaryPublicId: response.originalCloudinaryPublicId,
              mimeType: file.mimeType,
              size: file.size,
            });
          } else {
            throw new Error(response.message || `Upload failed for ${file.name}`);
          }
          setUploadProgress(Math.round(((i + 1) / totalFiles) * 100));
          console.log(`[Upload] ${i + 1}/${totalFiles} uploaded in ${Date.now() - fileUploadStart}ms`);
        }

        setFilesInfo(prev => [...(prev || []), ...newUploadedFiles]);
        Toast.show({
          type: 'success',
          text1: 'Success',
          text2: `${newUploadedFiles.length} file(s) uploaded`,
        });
      } catch (uploadError) {
        console.error('Upload error:', uploadError);
        Toast.show({
          type: 'error',
          text1: 'Upload Failed',
          text2: uploadError.message || 'Failed to upload files to cloud',
        });
      } finally {
        setIsUploading(false);
        setUploadProgress(0);
      }
    } catch (error) {
      console.error('Error picking files:', error);
      Toast.show({
        type: 'error',
        text1: 'Error',
        text2: 'Failed to pick files',
      });
    }
  };

  // Send message functionality
  const handleSendMessage = async (messageContent, fileData = null) => {
    const activeFiles = fileData || filesInfo;
    const hasFiles = Array.isArray(activeFiles) ? activeFiles.length > 0 : Boolean(activeFiles);

    // Validate message or file
    if (!messageContent.trim() && !hasFiles) return;

    setSending(true);
    try {
      const messageToSend = messageContent.trim() || '';

      // If file(s) exist, send with attachment data
      if (hasFiles) {
        const filesArray = Array.isArray(activeFiles) ? activeFiles : [activeFiles];
        const formattedAttachments = filesArray.map(f => ({
          attachmentUrl: f.url || f.secure_url,
          attachmentName: f.originalName || f.name || 'attachment',
          attachmentSize: f.size || 0,
          attachmentMime: f.mimeType || f.mimetype || 'application/octet-stream',
          attachmentPublicId: f.cloudinaryPublicId || null,
          attachmentOriginalUrl: f.originalUrl || null,
          attachmentOriginalPublicId: f.originalCloudinaryPublicId || null,
        }));

        await sendMessage(messageToSend, {
          attachments: formattedAttachments,
        });
      } else {
        // Send text-only message
        await sendMessage(messageToSend, undefined);
      }

      setFilesInfo([]); // Clear files after sending
      setCurrentInputLength(0); // Reset input length after sending
    } catch (error) {
      console.error('Error sending message:', error);
      Toast.show({
        type: 'error',
        text1: 'Error',
        text2: 'Failed to send message',
      });
    } finally {
      setSending(false);
    }
  };

  // Remove attached file functionality
  const handleRemoveFile = (indexToRemove) => {
    if (typeof indexToRemove === 'number') {
      setFilesInfo(prev => (prev || []).filter((_, idx) => idx !== indexToRemove));
    } else {
      setFilesInfo([]);
    }
    setUploadProgress(0);
    setIsUploading(false);
  };

  // Report functionality
  const handleReport = async (reportDetails = '') => {
    if (!selectedReportReason) return;

    setSubmittingReport(true);
    try {
      const api = ApiService;
      await api.init();

      const reportedUserId =
        route.params?.freelancer?.user?.id ||
        route.params?.freelancer?.userId ||
        route.params?.freelancerId ||
        thread?.freelancer?.userId;

      const res = await api.makeRequest('/chats/report', {
        method: 'POST',
        body: JSON.stringify({
          threadId: thread?.id,
          reason: selectedReportReason,
          reportedUserId: reportedUserId,
          details: reportDetails,
        }),
      });

      if (res.success) {
        Toast.show({
          type: 'success',
          text1: 'Success',
          text2: 'Report submitted successfully',
        });
        setReportModalVisible(false);
        setSelectedReportReason(null);
      } else {
        throw new Error(res.error || res.message || 'Failed to submit report');
      }
    } catch (error) {
      console.error('Error submitting report:', error);
      Toast.show({
        type: 'error',
        text1: 'Error',
        text2: error.message || 'Failed to submit report',
      });
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleBlock = async () => {
    try {
      await api.init();
      const res = await api.makeRequest(`/chats/block`, {
        method: "POST",
        body: JSON.stringify({
          threadId: thread?.id,
          userId: userData.id,
          blockedUserId: route.params?.freelancer?.user?.id || route.params?.freelancer?.userId || route.params?.freelancer?.id,
        }),
      });

      if (res.success) {
        Toast.show({
          type: "success",
          text1: "Success",
          text2: "User blocked successfully",
        });
        await mutateThread?.();
      }
    } catch (err) {
      const isAlready = err.message?.toLowerCase().includes("already blocked");
      Toast.show({
        type: isAlready ? "info" : "error",
        text1: isAlready ? "Already Blocked" : "Error",
        text2: err.message || "Failed to block user",
      });
    }
  };

  const handleReject = async () => {
    const jobId = route.params.jobId || route.params.projectId;
    const freelancerId = route.params.freelancer?.id || route.params.freelancer?.userId;
    const threadId = route.params.threadId || thread?.id;

    if (!jobId || !freelancerId) {
      Toast.show({
        type: "error",
        text1: "Error",
        text2: "Missing job or freelancer information",
      });
      return;
    }

    try {
      await api.init();
      
      const res = await api.makeRequest(`/jobs/${jobId}/reject-freelancer`, {
        method: "POST",
        body: JSON.stringify({
          freelancerId,
          threadId,
        }),
      });
      console.log('Client reject freelancer response:', res);

      if (res.success) {
        Toast.show({
          type: "success",
          text1: "Success",
          text2: "Freelancer rejected successfully",
        });
        mutateJob();
        mutateThread?.();
        mutateMessages();
        navigation.goBack();
      } else {
        Toast.show({
          type: "error",
          text1: "Error",
          text2: res.message || "Failed to reject freelancer",
        });
      }
    } catch (err) {
      console.error("Rejection error:", err);
      Toast.show({
        type: "error",
        text1: "Error",
        text2: "Failed to reject freelancer",
      });
    }
  };

  const handleConfirm = async () => {
    setModalVisible(false);
    try {
      await api.init();
      const res = await api.makeRequest(`/jobs/${route.params.jobId || route.params.projectId}/assign`, {
        method: "PATCH",
        body: JSON.stringify({
          freelancerId: route.params.freelancer.id,
        }),
      });

      // Offers not confirmed by both sides: nothing was assigned, so show a message (not an error)
      if (res && res.code === "OFFER_NOT_CONFIRMED") {
        Toast.show({
          type: "error",
          text1: "Offer mismatch",
          text2: "Please review the latest offer and negotiate again.",
        });
        return;
      }

      if (res && res.requiresPayment) {
        // Pay only the shortfall through the active payment gateway, then assign again with the reserved amount
        const shortfall = Number(res.shortfall) || Number(res.additionalAmount) || 0;
        Alert.alert(
          "Additional Payment Required",
          res.message || `Pay ₹${shortfall.toFixed(2)} to cover the negotiated amount and assign the freelancer.`,
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Pay and Assign",
              onPress: async () => {
                const paid = await payAmountToWallet({
                  amount: shortfall,
                  name: userData?.fullName || "Client",
                  email: userData?.email || "",
                  phone: userData?.mobile || "",
                  pictureUrl: undefined,
                  description: `Negotiated job amount ₹${shortfall.toFixed(2)}`,
                });
                if (!paid.success) {
                  if (!paid.cancelled) {
                    Toast.show({ type: "error", text1: "Payment Failed", text2: paid.message });
                  }
                  return;
                }
                await handleConfirm();
              },
            },
          ]
        );
        return;
      }

      if (res && res.success) {
        Toast.show({
          type: "success",
          text1: "Success",
          text2: "Freelancer assigned successfully",
        });
        // Mutate job and messages immediately to update UI
        mutateJob();
        mutateThread?.();
        mutateMessages();
      }
    } catch (err) {
      const isBlocked = err.message?.toLowerCase().includes("blocked");
      Toast.show({
        type: "error",
        text1: isBlocked ? "Cannot Assign Freelancer" : "Error",
        text2: err.message || "Failed to assign freelancer"
      });
    }
  };

  const handleCancelJob = async (reason) => {
    try {
      await api.init();
      const res = await api.makeRequest(`/jobs/${route.params.jobId || route.params.projectId}/cancel`, {
        method: "PATCH",
        body: JSON.stringify({
          reason: reason || undefined,
        }),
      });

      if (res.success) {
        await Promise.all([
          mutateJob?.(),
          mutateThread?.(),
          mutateMessages?.(),
        ]);
        Toast.show({
          type: "success",
          text1: "Success",
          text2: "Job cancelled successfully",
        });
        setCancelModalVisible(false);
        navigation.goBack();
      }
    } catch (err) {
      Toast.show({
        type: "error",
        text1: "Error",
        text2: "Failed to cancel job",
      });
    }
  };

  const handleFindAnother = async () => {
    try {
      await api.init();
      const res = await api.makeRequest(`/jobs/${route.params.jobId || route.params.projectId}/find-another`, {
        method: "PATCH",
      });

      if (res.success) {
        await Promise.all([
          mutateJob?.(),
          mutateThread?.(),
          mutateMessages?.(),
        ]);
        Toast.show({
          type: "success",
          text1: "Success",
          text2: "Job reopened for other freelancers",
        });
        setCancelModalVisible(false);
      }
    } catch (err) {
      Toast.show({
        type: "error",
        text1: "Error",
        text2: err?.message || "Failed to reopen job",
      });
    }
  };

  const handleReportNoSubmission = async () => {
    try {
      await api.init();
      const res = await api.makeRequest(`/jobs/${route.params.jobId || route.params.projectId}/report-no-submission`, {
        method: "POST",
        body: JSON.stringify({}),
      });

      if (res.success) {
        await Promise.all([
          mutateJob?.(),
          mutateThread?.(),
          mutateMessages?.(),
        ]);
        Toast.show({
          type: "success",
          text1: "Report Submitted",
          text2: "Job closed with a full refund to you",
        });
        navigation.goBack();
      }
    } catch (err) {
      Toast.show({
        type: "error",
        text1: "Cannot Submit Report",
        text2: err.message || "Failed to report freelancer",
      });
    }
  };

  const handleRequestCompletion = () => {
    const pType = (job?.projectType || job?.jobType || '').toLowerCase();
    const isOnSite = pType === 'on-site' || (pType !== 'remote' && job?.location?.toLowerCase() !== 'remote');
    if (isOnSite && !job?.otpVerifiedAt) {
      Alert.alert(
        'OTP Not Verified',
        'The freelancer must complete the OTP verification flow before project completion can be requested.',
        [{ text: 'OK' }]
      );
      return;
    }
    setShowConfirmationModal(true);
  };

  const handleReviewPress = (message) => {
    setReviewMessageId(message.id);
    setReviewModalVisible(true);
  };

  const handleReviewPressManual = () => {
    // Try to find a pending review request in messages
    const pendingReviewMsg = messages.find(m => {
      if (m.messageType !== 'review_request') return false;
      try {
        const content = JSON.parse(m.messageContent);
        return content.status === 'pending';
      } catch (e) { return false; }
    });

    if (pendingReviewMsg) {
      handleReviewPress(pendingReviewMsg);
    } else {
      // Just open the modal
      setReviewMessageId(null);
      setReviewModalVisible(true);
    }
  };

  const calculateReviewLevel = (totalXP) => {
    // Client side estimation optional, backend handles it.
  };

  const handleSubmitReview = async (reviewData) => {
    setSubmittingReview(true);
    try {
      await api.init();
      const { ratings, reviewText } = reviewData;
      const averageRating = parseFloat(((ratings.experience + ratings.knowledge + ratings.response) / 3).toFixed(1));

      console.log("Submitting review with job:", job);
      console.log("Freelancer params:", route.params.freelancer); // Added log
      if (!job?.clientId) {
        console.error("Job or clientId missing:", job);
        Toast.show({
          type: 'error',
          text1: 'Error',
          text2: 'Missing job or client information'
        });
        setSubmittingReview(false);
        return;
      }

      const res = await api.makeRequest('/reviews', {
        method: 'POST',
        body: JSON.stringify({
          reviewerId: userData.id, // Use User ID
          revieweeId: route.params.freelancer.user.id, // Use Freelancer's User ID
          jobId: route.params.jobId || route.params.projectId,
          rating: Math.round(averageRating),
          ratingDetails: ratings, // Send detailed ratings
          reviewText: reviewText,
          reviewType: 'FREELANCER',
          messageId: reviewMessageId
        })
      });

      if (res.success) {
        Toast.show({
          type: 'success',
          text1: 'Review Submitted',
          text2: 'Thank you for your feedback!'
        });
        setReviewModalVisible(false);
        // Refresh messages to show updated status
        mutateMessages();
        mutateJob();
      } else {
        throw new Error(res.error || res.message || "Failed to submit review");
      }
    } catch (error) {
      console.error("Submit review error", error);
      Toast.show({
        type: 'error',
        text1: 'Error',
        text2: 'Failed to submit review'
      });
    } finally {
      setSubmittingReview(false);
    }
  };

  const confirmRequestCompletion = async () => {
    setShowConfirmationModal(false);
    try {
      await api.init();
      const res = await api.makeRequest(`/chats/message/completion-request/client`, {
        method: 'POST',
        body: JSON.stringify({
          threadId: thread.id,
          jobId: job?.id
        }),
      });

      if (res.success) {
        Toast.show({
          type: 'success',
          text1: 'Success',
          text2: 'Completion request sent to freelancer',
        });
        // Refresh messages to show the new completion request using SWR
        mutateMessages();
        mutateJob();
        mutateThread?.();
      }
    } catch (error) {
      console.error('Error sending completion request:', error);
      Toast.show({
        type: 'error',
        text1: 'Error',
        text2: 'Failed to send completion request',
      });
    }
  };

  useEffect(() => {
    if (job?.priceChangeRequested) {
      setShowOtpModal(true);
    }
  }, [job?.priceChangeRequested]);

  const renderDeadlineSection = () => {
    if (!job) return null;

    // Only render deadline, completion, and OTP controls if job is assigned to this freelancer
    const targetFreelancerId = route.params?.freelancer?.id || route.params?.freelancerId;
    if (!job?.assignedFreelancerId || (targetFreelancerId && job.assignedFreelancerId !== targetFreelancerId)) {
      return null;
    }

    const isCancelled = ["CANCELLED", "CANCELLED_BY_CLIENT", "CANCELLED_BY_FREELANCER", "CANCELLED_SCOPE_MISMATCH", "DEADLINE_EXPIRED"].includes(job?.jobStatus);
    const isDisputed = ["DISPUTE_OPEN", "DISPUTED"].includes(job?.jobStatus) || Boolean(job?.disputeId);
    const pType = (job?.projectType || job?.jobType || '').toLowerCase();
    const isOnSite = pType.includes('on-site') || (!pType.includes('remote') && job?.location?.toLowerCase() !== 'remote');
    // Remote jobs: 12h grace period display (exact expiry from server, fallback = deadline + 12h)
    const graceBaseTs = job?.workDeadline || job?.deadlineDate;
    const graceExpiresAt = !isOnSite && graceBaseTs
      ? (job?.freelancerGracePeriodExpiresAt || new Date(new Date(graceBaseTs).getTime() + 12 * 60 * 60 * 1000).toISOString())
      : null;
    const activeStatuses = ["ACCEPTED", "IN_PROGRESS", "CONFIRMED", "FREELANCER_TRAVELLING", "ARRIVED", "JOB_STARTED", "WORK_SUBMITTED"];
    const isActive = activeStatuses.includes(chatStatus) || activeStatuses.includes(job?.jobStatus?.toUpperCase());

    const isCompleted = ["WORK_ACCEPTED", "COMPLETED", "CLOSED"].includes(job?.jobStatus);
    const isAutoAccepted = job?.jobStatus === "AUTO_ACCEPTED";

    return (
      <View style={styles.deadlineContainer}>
        {isCancelled ? (
          <DeadlineTimer
            jobCancelled={true}
            style={{
              timeBox: styles.timeBox,
              timeText: styles.timeText,
              unitText: styles.unitText,
              completedText: styles.conColorc,
              timeContainer: styles.timeContainer,
            }}
          />
        ) : isDisputed ? (
          <DeadlineTimer
            isDisputed={true}
            style={{
              timeBox: styles.timeBox,
              timeText: styles.timeText,
              unitText: styles.unitText,
              completedText: styles.conColorc,
              timeContainer: styles.timeContainer,
            }}
          />
        ) : isAutoAccepted ? (
          <View style={styles.conColorc}>
            <Text style={styles.completedText}>Work Auto Accepted ✓</Text>
            <Text style={[styles.completedText, { fontSize: 11, marginTop: 3, opacity: 0.9, textAlign: "center" }]}>
              Review period expired — payment released to freelancer
            </Text>
          </View>
        ) : isCompleted ? (
          <View style={styles.conColorc}>
            <Text style={styles.completedText}>Project Completed ✓</Text>
          </View>
        ) : (
          <View style={styles.deadlineTimerContainer}>
            <DeadlineTimer
              deadline={job?.deadlineDate}
              jobCompleted={isCompleted}
              jobCancelled={false}
              isDisputed={false}
              graceExpiresAt={graceExpiresAt}
              style={{
                timeBox: styles.timeBox,
                timeText: styles.timeText,
                unitText: styles.unitText,
                completedText: styles.conColorc,
                timeContainer: styles.timeContainer,
                label: { fontSize: 11, fontWeight: '600', marginBottom: 2, color: currentTheme.text || '#1E293B' },
              }}
            />
          </View>
        )}

        {/* On-Site Job / Price Change: Show OTP / Price Change Review Button for Client below deadline timer */}
        {(isOnSite || job?.priceChangeRequested) && !isCancelled && (
          <TouchableOpacity
            style={{
              backgroundColor: job?.priceChangeRequested ? "#F59E0B" : "#111827",
              paddingVertical: 8,
              paddingHorizontal: 14,
              borderRadius: 10,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              marginTop: 6,
              borderWidth: 1,
              borderColor: job?.priceChangeRequested ? "#F59E0B" : "#374151",
            }}
            onPress={() => setShowOtpModal(true)}
            activeOpacity={0.8}
          >
            <Ionicons
              name={job?.priceChangeRequested ? "warning" : "key-outline"}
              size={16}
              color={job?.priceChangeRequested ? "#0F172A" : "#F59E0B"}
              style={{ marginRight: 6 }}
            />
            <Text
              style={{
                color: job?.priceChangeRequested ? "#0F172A" : "#FFFFFF",
                fontWeight: "800",
                fontSize: 12,
              }}
            >
              {job?.priceChangeRequested ? "⚠️ Review Price Request" : "Show OTP"}
            </Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const handleConfirmProjComp = async () => {
    if (submittingProjComp) return;
    setSubmittingProjComp(true);
    try {
      await api.init();

      if (job?.paymentMethod === 'CASH') {
        const res = await api.makeRequest(`/jobs/${route.params.jobId || route.params.projectId}/complete-cash`, {
          method: "POST",
          body: JSON.stringify({
            userRole: "client",
            threadId: thread?.id,
            freelancerId: route.params.freelancer.id,
            budgetAmount: job.budgetAmount
          }),
        });

        if (res.success) {
          Toast.show({
            type: "success",
            text1: "Success",
            text2: res.message || "Project completion initiated",
          });
          mutateMessages();
        }
      } else {
        const res = await api.makeRequest(`/jobs/${route.params.jobId || route.params.projectId}/complete`, {
          method: "POST",
          body: JSON.stringify({
            userRole: "client",
          }),
        });

        if (res.success) {
          Toast.show({
            type: "success",
            text1: "Success",
            text2: "Project marked as completed",
          });
          mutateMessages();
          mutateJob();
        }
      }
    } catch (err) {
      Toast.show({
        type: "error",
        text1: "Error",
        text2: err.message || "Failed to mark project as completed",
      });
    } finally {
      setSubmittingProjComp(false);
    }
  };

  const renderAssignmentBanner = () => {
    if (!job?.assignedFreelancerId) return null;

    if (job.assignedFreelancerId !== route.params.freelancer.id) {
      return (
        <View style={styles.assignedBanner}>
          <Text style={styles.assignedText}>
            You have assigned this job to another freelancer
          </Text>
        </View>
      );
    }

    return null;
  };

  console.log({ job });


  return (
    <SafeAreaView
      style={{
        flex: 1,
        backgroundColor: currentTheme.background || "#fff",
      }}
    >
      <KeyboardControllerAvoidingView style={{ flex: 1 }} behavior="padding">
      <View style={styles.container}>
        <ChatHeader
          user={route.params.freelancer}
          chatStatus={chatStatus}
          onBack={() => navigation.goBack()}
          onViewProfile={handleViewProfile}
          showMenu={showMenu}
          setShowMenu={setShowMenu}
          onMenuAction={handleMenuAction}
          menuOptions={
            (() => {
              const baseOptions = ["View Profile", "Block", "Report"];

              const isJobInactive = ['DISPUTE_RESOLVED', 'DISPUTE_OPEN', 'DISPUTED', 'CANCELLED', 'CANCELLED_BY_CLIENT', 'CANCELLED_BY_FREELANCER', 'CANCELLED_SCOPE_MISMATCH', 'DEADLINE_EXPIRED', 'WORK_ACCEPTED', 'COMPLETED', 'CLOSED', 'AUTO_ACCEPTED'].includes(job?.jobStatus);
              const pType = (job?.projectType || job?.jobType || '').toLowerCase();
              const isOnSite = pType === 'on-site' || (pType !== 'remote' && job?.location?.toLowerCase() !== 'remote');
              const canRequestCompletion = !isJobInactive && chatStatus === "IN_PROGRESS" && !job?.completedStatus && (!isOnSite || ['JOB_STARTED', 'WORK_COMPLETED', 'PAYMENT_RELEASED'].includes(job?.jobStatus));

              // Check if on-site job is past OTP+5min window (cancel blocked, must raise dispute)
              const otpVerified = !!job?.otpVerifiedAt;
              const postOtpExpiry = job?.postOtpCancellationWindowExpiresAt ? new Date(job.postOtpCancellationWindowExpiresAt).getTime() : 0;
              const isPastPostOtpWindow = otpVerified && postOtpExpiry > 0 && Date.now() > postOtpExpiry;
              const isOnSiteCancelBlocked = isOnSite && isPastPostOtpWindow;

              // Add Write Review option if job is completed
              if (job?.jobStatus === "COMPLETED") {
                baseOptions.push("Write Review");
              }

              if (!isJobInactive && job?.assignedFreelancerId === route.params.freelancer.id &&
                (chatStatus === "ACCEPTED" || chatStatus === "IN_PROGRESS")) {
                if (isOnSiteCancelBlocked) {
                  baseOptions.push("Raise Dispute");
                } else {
                  baseOptions.push("Cancel Job");
                }
                if (canRequestCompletion) {
                  baseOptions.push("Request Project Completion");
                }
              }

              // After acceptance / auto-accept: allow client to finalize to COMPLETED (Write Review requires COMPLETED)
              const isSettledAwaitingClose = ["WORK_ACCEPTED", "AUTO_ACCEPTED"].includes(job?.jobStatus);
              if (
                isSettledAwaitingClose &&
                !job?.completedStatus &&
                job?.assignedFreelancerId === route.params.freelancer.id &&
                (chatStatus === "ACCEPTED" || chatStatus === "IN_PROGRESS") &&
                (!isOnSite || ["JOB_STARTED", "WORK_COMPLETED", "PAYMENT_RELEASED"].includes(job?.jobStatus))
              ) {
                baseOptions.push("Mark Project Completed");
              }

              // Remote job: deadline + 12h grace passed with no submission -> report freelancer
              const workDeadlineTs = job?.workDeadline ? new Date(job.workDeadline).getTime() : 0;
              const isGraceExpired = workDeadlineTs > 0 && Date.now() > workDeadlineTs + 12 * 60 * 60 * 1000;
              const canReportNoSubmission = !isJobInactive && !isOnSite && isGraceExpired &&
                ["CONFIRMED", "IN_PROGRESS"].includes(job?.jobStatus) &&
                job?.assignedFreelancerId === route.params.freelancer.id;
              if (canReportNoSubmission) {
                baseOptions.push("Report No Submission");
              }
              return baseOptions;
            })()
          }
        />

        {renderAssignmentBanner()}

        <ClientActions
          job={job}
          freelancer={route.params.freelancer}
          chatStatus={chatStatus}
          onAccept={() => setModalVisible(true)}
          onReject={handleReject}
          onCancelJob={() => setCancelModalVisible(true)}
          onConfirmCompletion={handleConfirmProjComp}
        />

        <View style={{ flex: 1, position: "relative" }}>
          {/* PRICE CHANGE REQUEST ALERT BANNER FOR CLIENT */}
          {Boolean(job?.priceChangeRequested) && (
            <TouchableOpacity
              style={{
                backgroundColor: "#1E1B4B",
                borderWidth: 1.5,
                borderColor: "#F59E0B",
                borderRadius: 14,
                padding: 14,
                marginHorizontal: 12,
                marginTop: 8,
                marginBottom: 8,
                elevation: 5,
              }}
              onPress={() => setShowOtpModal(true)}
              activeOpacity={0.85}
            >
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Ionicons name="warning" size={20} color="#F59E0B" />
                  <Text style={{ color: "#F59E0B", fontWeight: "800", fontSize: 14, letterSpacing: 0.3 }}>
                    PRICE CHANGE REQUESTED
                  </Text>
                </View>
                <View style={{ backgroundColor: "#F59E0B", paddingVertical: 4, paddingHorizontal: 10, borderRadius: 6 }}>
                  <Text style={{ color: "#0F172A", fontWeight: "800", fontSize: 11 }}>ACTION REQUIRED</Text>
                </View>
              </View>

              <Text style={{ color: "#E2E8F0", fontSize: 13, lineHeight: 18, marginBottom: 8 }}>
                Freelancer requested to update booking amount from <Text style={{ textDecorationLine: "line-through", color: "#94A3B8" }}>₹{job.budgetAmount}</Text> to <Text style={{ fontWeight: "800", color: "#38BDF8" }}>₹{job.priceChangeRequested}</Text>.
              </Text>

              {Boolean(job?.priceChangeReason) && (
                <View style={{ backgroundColor: "#0F172A", padding: 8, borderRadius: 8, marginBottom: 10 }}>
                  <Text style={{ color: "#94A3B8", fontSize: 11, fontWeight: "700", marginBottom: 2 }}>Reason:</Text>
                  <Text style={{ color: "#F1F5F9", fontSize: 12 }} numberOfLines={2}>{job.priceChangeReason}</Text>
                </View>
              )}

              <View style={{ backgroundColor: "#22C55E", paddingVertical: 10, borderRadius: 10, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ color: "#FFFFFF", fontWeight: "800", fontSize: 13 }}>Tap to Review (Accept / Cancel)</Text>
              </View>
            </TouchableOpacity>
          )}

          {renderDeadlineSection()}

          {hasUnansweredOffer && !showOfferPopup && (
            <TouchableOpacity
              onPress={() => setDismissedOfferId(null)}
              activeOpacity={0.85}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 12, marginTop: 6, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, backgroundColor: "#6D28D9" }}
            >
              <Ionicons name="alert-circle" size={18} color="#FFFFFF" />
              <Text style={{ flex: 1, color: "#FFFFFF", fontWeight: "700", fontSize: 13 }}>
                {route.params.freelancer?.user?.fullName || "The freelancer"} sent an offer. Tap to respond.
              </Text>
            </TouchableOpacity>
          )}

          {(clientOffer || freelancerOffer || isNegotiable) && !isNegotiationOpen && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 12, marginTop: 6, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: "#F5F3FF", borderWidth: 1, borderColor: "#DDD6FE" }}>
              <Ionicons name="information-circle" size={18} color="#6D28D9" />
              <Text style={{ flex: 1, fontSize: 12, color: "#4C1D95", fontWeight: "600" }}>
                To negotiate the price and days, tap the arrow on the right to open Negotiation.
              </Text>
            </View>
          )}

          <FlatList
            inverted={Boolean(sortedChatMessages && sortedChatMessages.length > 0)}
            data={sortedChatMessages}
            extraData={job}
            keyExtractor={(item) => item.id}
            renderItem={({ item, index }) => {
              const previousItemInTime = sortedChatMessages[index + 1];
              const showDateHeader =
                index === sortedChatMessages.length - 1 ||
                isDifferentCalendarDay(item.createdAt, previousItemInTime?.createdAt);
              const dateLabel = showDateHeader ? getWhatsAppDateHeader(item.createdAt) : null;

              return (
                <View style={{ width: '100%' }}>
                  {showDateHeader && dateLabel ? (
                    <View style={styles.dateHeaderContainer}>
                      <View style={styles.dateHeaderBadge}>
                        <Text style={styles.dateHeaderText}>{dateLabel}</Text>
                      </View>
                    </View>
                  ) : null}
                  <MessageItem
                    messageItem={item}
                    message={item.messageContent}
                    isCurrentUser={item.senderId === userData?.id}
                    media={item.userMedia}
                    isUploading={item.isUploading}
                    currentUserId={userData?.id}
                    userRole="client"
                    jobStatus={jobStatus}
                    agreedAmount={agreedAmount}
                    job={job}
                    onMessageUpdate={(type, data) => {
                      if (type === 'review_press') {
                        handleReviewPress(data);
                      } else if (type === 'dispute_press') {
                        setDisputeModalVisible(true);
                      } else {
                        mutateMessages();
                      }
                    }}
                  />
                </View>
              );
            }}
            style={styles.chatList}
            contentContainerStyle={styles.chatListContainer}
          />

          {(!messages || messages.length === 0) && (
            <View style={styles.chatWarning}>
              <Ionicons name="information-circle-outline" size={14} color="#D97706" style={{ marginRight: 6 }} />
              <Text style={styles.chatWarningText}>
                This chat is recorded. If any issues arise, the conversation will be reviewed.
              </Text>
            </View>
          )}

          {jobStatus === "OPEN" && characterLimit && (
            <View style={styles.limit}>
              <Text style={styles.limitchar}>Character Limit Active</Text>
              <Text style={styles.limitvar}>
                {charactersRemaining !== null
                  ? `${Math.max(0, charactersRemaining - currentInputLength)} characters remaining (${charactersUsed + currentInputLength}/${characterLimit} used)`
                  : `Maximum ${characterLimit} characters total`
                }
              </Text>
              <Text style={styles.limitInfo}>
                {`Limit will be removed once you accept the freelancer for this job.`}
              </Text>
              {otherCharactersRemaining === 0 && (
                <Text style={styles.limitWarn}>
                  {`Freelancer has exhausted their character limit.`}
                </Text>
              )}
            </View>
          )}

          {chatStatus === "BLOCKED" ? (
            <View style={styles.blockedBanner}>
              <Ionicons name="lock-closed-outline" size={18} color="#EF4444" style={{ marginRight: 8 }} />
              <Text style={styles.blockedBannerText}>
                This conversation has been blocked. You cannot send messages.
              </Text>
            </View>
          ) : (
            <ChatInput
              onSend={handleSendMessage}
              onFilePick={handleFilePick}
              onRemoveFile={handleRemoveFile}
              characterLimit={characterLimit}
              charactersRemaining={charactersRemaining}
              onInputChange={setCurrentInputLength}
              filesInfo={filesInfo}
              sending={sending}
              isUploading={isUploading}
              uploadProgress={uploadProgress}
            />
          )}

          {isNegotiationOpen && (
            <View style={styles.drawerOverlay}>
              <TouchableOpacity
                style={styles.drawerBackdrop}
                activeOpacity={1}
                onPress={() => setIsNegotiationOpen(false)}
              />
              <View style={styles.drawerContainer}>
                <TouchableOpacity
                  style={styles.drawerToggleHandle}
                  onPress={() => setIsNegotiationOpen(false)}
                  activeOpacity={0.85}
                >
                  <Ionicons name="chevron-back" size={18} color="#FFFFFF" />
                </TouchableOpacity>

                <NegotiationPanel
                  role="client"
                  otherPartyName={
                    route.params.freelancer?.user?.fullName ||
                    route.params.freelancer?.fullName ||
                    route.params.freelancer?.name ||
                    "Freelancer"
                  }
                  clientOffer={clientOffer}
                  freelancerOffer={freelancerOffer}
                  agreedAmount={agreedAmount}
                  clientDays={clientDays}
                  freelancerDays={freelancerDays}
                  agreedDays={agreedDays}
                  isNegotiable={isNegotiable}
                  onUpdateOffer={updateOffer}
                  onRefresh={() => {
                    mutateThread?.();
                    mutateMessages?.();
                  }}
                  onViewProposalDetails={() => {
                    navigation.navigate("JobDetailsChat", { jobId: job?.id || route.params.jobId });
                  }}
                  jobId={job?.id || route.params.jobId}
                  jobDays={job?.workDurationDays}
                  threadId={negotiationThreadId}
                  confirmation={offerState}
                  onOfferChanged={offerState.refresh}
                  onClose={() => setIsNegotiationOpen(false)}
                />
              </View>
            </View>
          )}
        </View>

        <WarningModal
          visible={modalVisible}
          onConfirm={handleConfirm}
          onCancel={() => setModalVisible(false)}
        />

        <CancelJobModal
          visible={cancelModalVisible}
          onConfirm={handleCancelJob}
          onCancel={() => setCancelModalVisible(false)}
          jobBudget={job?.budgetAmount}
          withinGraceWindow={withinGraceWindow}
          onFindAnother={handleFindAnother}
        />

        <ReportModal
          visible={reportModalVisible}
          onClose={() => setReportModalVisible(false)}
          onSubmit={handleReport}
          selectedReason={selectedReportReason}
          onSelectReason={setSelectedReportReason}
          isSubmitting={submittingReport}
        />

        <DisputeModal
          visible={disputeModalVisible}
          onClose={() => setDisputeModalVisible(false)}
          jobId={job?.id || route.params.jobId}
          onDisputeRaised={() => {
            mutateJob?.();
            mutateThread?.();
          }}
        />

        <ReviewFormModal
          visible={reviewModalVisible}
          onClose={() => setReviewModalVisible(false)}
          onSubmit={handleSubmitReview}
          isSubmitting={submittingReview}
        />

        <Modal
          animationType="slide"
          transparent={true}
          visible={showConfirmationModal}
          onRequestClose={() => setShowConfirmationModal(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Confirm Project Completion</Text>
              <Text style={styles.modalMessage}>
                By requesting project completion, you confirm that:
                {'\n\n'}• The work meets your requirements
                {'\n'}• There are no pending issues or conflicts
                {'\n'}• You are ready to proceed with payment
                {'\n\n'}Are you sure you want to proceed?
              </Text>

              <View style={styles.modalButtons}>
                <TouchableOpacity
                  style={[styles.modalButton, styles.cancelButton]}
                  onPress={() => setShowConfirmationModal(false)}
                >
                  <Text style={styles.cancelButtonText}>Cancel</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.modalButton, styles.confirmButton]}
                  onPress={confirmRequestCompletion}
                >
                  <Text style={styles.confirmButtonText}>Confirm</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        <OnSiteOtpModal
          visible={showOtpModal}
          onClose={() => setShowOtpModal(false)}
          jobId={route.params.jobId || route.params.projectId}
          job={job}
          userRole="client"
          onJobUpdated={() => {
            mutateJob?.();
            mutateThread?.();
            mutateMessages?.();
          }}
        />

        {(clientOffer || freelancerOffer || isNegotiable) && !isNegotiationOpen && (
          <TouchableOpacity
            style={styles.floatingSideToggle}
            onPress={() => setIsNegotiationOpen(true)}
            activeOpacity={0.85}
          >
            <Ionicons name="chevron-forward" size={22} color="#FFFFFF" />
          </TouchableOpacity>
        )}

        <OfferUpdatedModal
          visible={showOfferPopup}
          otherPartyName={route.params.freelancer?.user?.fullName || route.params.freelancer?.fullName || "Freelancer"}
          amount={offerState.latest?.amount}
          days={offerState.latest?.days}
          busy={offerPopupBusy}
          onAccept={confirmLatestOffer}
          onSuggest={() => {
            setDismissedOfferId(offerState.latest?.id);
            setSuggestedOfferId(offerState.latest?.id);
            setIsNegotiationOpen(true);
          }}
          onClose={() => setDismissedOfferId(offerState.latest?.id)}
        />

        <Toast />
      </View>
    </KeyboardControllerAvoidingView>
    </SafeAreaView>
  );
};

export default ClientChat;