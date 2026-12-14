// API service for communicating with the Bird Earner Node.js backend

import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

// Dev backend address. This must be reachable FROM THE PHONE, so use the
// machine's LAN IP (the phone and this machine must be on the same Wi-Fi).
// The previous value was a Cloudflare *quick-tunnel* URL: those hostnames are
// regenerated on every `cloudflared tunnel --url ...` restart, so the old one
// stopped resolving and every request failed with "Network request failed".
// To use a tunnel instead, start cloudflared and paste its fresh
// https://<random>.trycloudflare.com/api URL here.
// const DEV_API_BASE_URL = "http://10.189.45.249:3001/api";
const DEV_API_BASE_URL = "https://api.birdearner.com/api";

const PROD_API_BASE_URL = "https://api.birdearner.com/api";
const API_BASE_URL = __DEV__ ? DEV_API_BASE_URL : PROD_API_BASE_URL;

// Endpoints where 401 means bad credentials / public auth flow — not an expired session
const PUBLIC_AUTH_ENDPOINTS = [
  "/auth/login",
  "/auth/google",
  "/auth/apple",
  "/auth/send-verification-otp",
  "/auth/verify-email",
  "/auth/forgot-password",
  "/auth/reset-password",
  "/auth/verify-otp",
  "/check-email",
  "/signup/client",
  "/signup/freelancer",
  "/services",
  "/transcribe",
];

const isPublicAuthEndpoint = (endpoint = "") => {
  const path = endpoint.split("?")[0];
  return PUBLIC_AUTH_ENDPOINTS.some(
    (publicPath) => path === publicPath || path.startsWith(`${publicPath}/`)
  );
};

// upload image categories are mentioned over here, above uploadImage function and in backend at /upload route
/** @type {const} */
const CATEGORIES = [
  "client_profile_photos",
  "freelancer_profile_photos",
  "client_cover_photos",
  "freelancer_cover_photos",
  "freelancer_portfolios",
  "job_portfolios",
  "job_voice_notes",
];

// Expo's global fetch (winter fetch) converts FormData to bytes in JS and rejects
// React Native's `{uri, type, name}` file parts with "Unsupported FormDataPart
// implementation" — the request never leaves the device. XMLHttpRequest still
// streams local files natively (file:// and content://), so uploads go through
// this fetch-compatible XHR shim instead.
const xhrFetch = (url, options = {}, timeoutMs = 12000) =>
  new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const xhr = new XMLHttpRequest();
    console.log(`[XHR] -> ${options.method || "GET"} ${url} (timeout ${timeoutMs}ms)`);
    xhr.open(options.method || "GET", url, true);
    const isFormData = options.body instanceof FormData;
    const headers = options.headers || {};
    Object.keys(headers).forEach((key) => {
      const value = headers[key];
      if (value == null) return;
      // The multipart boundary must be set by the native layer for FormData
      if (isFormData && key.toLowerCase() === "content-type") return;
      xhr.setRequestHeader(key, value);
    });
    xhr.timeout = timeoutMs;
    // Log transfer progress so a slow transfer is distinguishable from a slow
    // server response (transfer vs Cloudinary processing time).
    let lastLoggedPct = 0;
    if (xhr.upload) {
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable || !e.total) return;
        const pct = Math.floor((e.loaded / e.total) * 100);
        if (pct >= lastLoggedPct + 25) {
          lastLoggedPct = pct - (pct % 25);
          console.log(`[XHR] uploading ${pct}% (${e.loaded}/${e.total} bytes)`);
        }
      };
    }
    xhr.onload = () => {
      console.log(`[XHR] <- ${url} status=${xhr.status} in ${Date.now() - startedAt}ms`);
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        text: async () => xhr.responseText,
        json: async () => JSON.parse(xhr.responseText || "null"),
      });
    };
    xhr.onerror = () => {
      console.warn(`[XHR] !! network error after ${Date.now() - startedAt}ms: ${url}`);
      reject(new Error(`Network request failed for ${url}`));
    };
    xhr.ontimeout = () => {
      console.warn(`[XHR] !! timeout after ${timeoutMs}ms: ${url}`);
      reject(new Error(`Timed out after ${timeoutMs}ms for ${url}`));
    };
    xhr.onabort = () => {
      console.warn(`[XHR] !! aborted after ${Date.now() - startedAt}ms: ${url}`);
      reject(new Error(`Aborted request for ${url}`));
    };
    xhr.send(options.body != null ? options.body : null);
  });

// Timeout wrapper: a dead tunnel / unreachable fallback host must never hang requests
const fetchWithTimeout = async (url, options = {}, timeoutMs = 12000) => {
  if (options && options.body instanceof FormData) {
    return xhrFetch(url, options, timeoutMs);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

class ApiService {
  constructor() {
    this.baseURL = API_BASE_URL;
    this.token = null;
    this.onUnauthorized = null;
    this._handlingUnauthorized = false;
    this._tunnelFailing = false;
  }

  getBaseUrl() {
    return API_BASE_URL;
  }

  // Register a handler (from AuthProvider) for expired/invalid sessions
  setUnauthorizedHandler(handler) {
    this.onUnauthorized = typeof handler === "function" ? handler : null;
  }

  async handleUnauthorized(message) {
    if (this._handlingUnauthorized) return;
    this._handlingUnauthorized = true;

    try {
      // Clear token first so parallel 401s don't keep firing authenticated calls
      await this.setAuthToken(null);
      await AsyncStorage.multiRemove(["userData", "userProfile", "authToken"]);

      if (this.onUnauthorized) {
        await this.onUnauthorized(message);
      }
    } catch (handlerError) {
      console.error("Unauthorized handler error:", handlerError);
    } finally {
      // Allow future session-expiry handling after the user logs in again
      setTimeout(() => {
        this._handlingUnauthorized = false;
      }, 2500);
    }
  }

  // Initialize token from storage
  async init() {
    try {
      const token = await AsyncStorage.getItem("authToken");
      if (token) {
        this.token = token;
        console.log("API Service initialized with token from storage");
      } else {
        console.log(
          "No token found in storage during API Service initialization"
        );
      }
      return this.token;
    } catch (error) {
      console.error("Error loading auth token:", error);
      return null;
    }
  }

  // Set auth token
  async setAuthToken(token) {
    this.token = token;
    if (token) {
      await AsyncStorage.setItem("authToken", token);
      console.log("Auth token set in API Service");
    } else {
      await AsyncStorage.removeItem("authToken");
      console.log("Auth token removed from API Service");
    }
    return token;
  }

  // Make authenticated requests
  async makeRequest(endpoint, options = {}) {
    const url = `${this.baseURL}${endpoint}`;
    const isPublic = isPublicAuthEndpoint(endpoint) || options.skipAuth === true;

    // If memory token is empty, try storage once (avoids stale in-memory clears)
    if (!this.token && !isPublic) {
      await this.init();
    }

    // Protected call with no session — clear stale UI session and fail fast
    if (!this.token && !isPublic) {
      await this.handleUnauthorized("No auth token");
      const authError = new Error("Authentication failed: Unauthorized");
      authError.status = 401;
      authError.isAuthError = true;
      throw authError;
    }

    const config = {
      headers: {
        ...options.headers,
      },
      ...options,
    };

    // Internal flag — don't forward to fetch
    delete config.skipAuth;

    // Only set Content-Type if not FormData (let fetch handle multipart)
    if (!(config.body instanceof FormData)) {
      config.headers['Content-Type'] = config.headers['Content-Type'] || 'application/json';
    } else {
      // For FormData, remove Content-Type header to let fetch set it with boundary
      delete config.headers['Content-Type'];
    }

    // Add auth token if available
    const hadToken = !!this.token;
    if (this.token) {
      config.headers["Authorization"] = `Bearer ${this.token}`;
    }

    try {
      let response;
      let responseText = "";
      let isHtmlOrBadGateway = false;

      // Dev fast path: dead tunnel already detected — go straight to local API (skip tunnel round-trip)
      let requestUrl = url;
      let usedFastPath = false;
      if (this._tunnelFailing && typeof __DEV__ !== "undefined" && __DEV__ && !url.includes(":3001")) {
        requestUrl = `${Platform.OS === 'android' ? "http://10.0.2.2:3001/api" : "http://localhost:3001/api"}${endpoint}`;
        usedFastPath = true;
      }

      // Uploads (FormData) must not share the 12s JSON budget: tunnel transfer +
      // Cloudinary round-trip routinely exceeds it, and the abort was falsely flagged
      // as "tunnel dead", which then poisoned every subsequent poll. They also get one
      // automatic retry — a connection dropped mid-transfer must not surface as
      // "Network request failed" when the tunnel itself is healthy.
      const isUpload = config.body instanceof FormData;
      const maxAttempts = isUpload ? 2 : 1;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          console.log(`[API] -> ${requestUrl}${attempt > 1 ? ` (retry ${attempt - 1})` : ""}`);
          // Uploads get a generous budget: tunnel transfer + Cloudinary round-trip
          // can exceed the 12s JSON budget, and the abort was falsely flagged as
          // "tunnel dead", poisoning every subsequent poll. Must stay ABOVE the
          // server's 240s Cloudinary idle timeout + buffering time.
          const timeoutMs = isUpload ? 420000 : 12000;
          response = await fetchWithTimeout(requestUrl, config, timeoutMs);
          responseText = await response.text();
          console.log(`[API] <- ${requestUrl} status=${response.status}`);
          isHtmlOrBadGateway = responseText.trim().startsWith("<") || responseText.includes("502 Bad Gateway") || responseText.includes("Cloudflare Tunnel error") || response.status === 502 || response.status === 503 || response.status === 530;
          break;
        } catch (netErr) {
          console.warn(`[API] !! ${requestUrl} failed/timed out:`, netErr?.message || netErr);
          isHtmlOrBadGateway = true;
          response = null;
          if (attempt >= maxAttempts) break;
          // If attempt 1 used the dev fast path (10.0.2.2 — unreachable on a real
          // device), don't repeat that dead URL: drop the latch and re-test the
          // real tunnel for the retry.
          if (usedFastPath) {
            this._tunnelFailing = false;
            requestUrl = url;
            usedFastPath = false;
          }
          console.warn(`[API] retrying upload ${endpoint} once...`);
        }
      }

      if (!usedFastPath && typeof __DEV__ !== "undefined" && __DEV__) {
        // Tunnel just failed -> remember so subsequent requests skip it
        this._tunnelFailing = isHtmlOrBadGateway || !response;
        // Tunnel answered normally -> recovered, use it again
        if (!isHtmlOrBadGateway && response) this._tunnelFailing = false;
      }

      // If Cloudflare URL returned HTML or failed in dev mode, try local API port 3001 fallback
      if (isHtmlOrBadGateway && __DEV__ && !url.includes(":3001")) {
        const fallbackHosts = Platform.OS === 'android'
          ? ["http://10.189.45.249:3001/api", "http://10.0.2.2:3001/api", "http://localhost:3001/api"]
          : ["http://10.189.45.249:3001/api", "http://localhost:3001/api", "http://10.0.2.2:3001/api"];

        console.log(`[API] primary failed for ${endpoint}, trying local fallback hosts...`);
        for (const fallbackHost of fallbackHosts) {
          try {
            const fallbackUrl = `${fallbackHost}${endpoint}`;
            const fallbackRes = await fetchWithTimeout(fallbackUrl, config, config.body instanceof FormData ? 30000 : 6000);
            const fallbackText = await fallbackRes.text();
            if (fallbackRes.ok && !fallbackText.trim().startsWith("<")) {
              console.log(`[API] fallback OK via ${fallbackHost}`);
              return JSON.parse(fallbackText);
            }
          } catch (fbErr) {
            // Ignore fallback failure
          }
        }
        console.warn(`[API] all fallback hosts failed for ${endpoint}`);
      }

      if (!response) {
        // Tunnel + every fallback failed. Clear the dead-tunnel latch so the next
        // request re-tests the real tunnel instead of staying pinned to the dev
        // fast path (10.0.2.2) forever — a single timed-out upload used to wedge
        // all later polls (job details/messages) into permanent network errors.
        this._tunnelFailing = false;
        throw new Error(`Network request failed for ${endpoint}`);
      }

      let data;
      try {
        data = JSON.parse(responseText);
      } catch (parseError) {
        console.error("JSON Parse Error:", parseError);
        console.error("Response was not valid JSON:", responseText);
        if (responseText.includes("502") || responseText.includes("error code:")) {
          throw new Error("Cloudflare Tunnel 502 Bad Gateway: The tunnel is pointing to port 3000, but your API server is running on port 3001.");
        }
        if (responseText.trim().startsWith("<")) {
          throw new Error("Server returned HTML instead of JSON. Please check if your Cloudflare tunnel is pointing to the correct API port (e.g. port 3001).");
        }
        throw new Error(`Invalid JSON response: ${responseText}`);
      }

      if (!response.ok) {
        // Expired / invalid JWT — force re-login once, don't crash callers
        if (response.status === 401 && hadToken && !isPublic) {
          const message = data.message || "Unauthorized";
          await this.handleUnauthorized(message);

          const authError = new Error(
            `Authentication failed: ${message}`
          );
          authError.status = 401;
          authError.isAuthError = true;
          throw authError;
        }

        if (response.status === 401 || response.status === 403) {
          const authError = new Error(
            `Authentication failed: ${data.message || "Access denied, please login again"}`
          );
          authError.status = response.status;
          authError.isAuthError = true;
          throw authError;
        }

        const apiErr = new Error(
          data.message || `HTTP error! status: ${response.status}`
        );
        apiErr.status = response.status;
        throw apiErr;
      }

      return data;
    } catch (error) {
      // Suppress noisy console.error terminal logs for expected client/validation errors (HTTP 4xx status)
      if (!error?.isAuthError && (!error?.status || error.status >= 500)) {
        console.error(`API Error for ${endpoint}:`, error);
      }
      throw error;
    }
  }

  // Check if email exists
  async checkEmail(email) {
    const response = await this.makeRequest("/check-email", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
    return response;
  }

  // Send verification OTP via SMS
  async sendVerificationOTP(mobile) {
    const response = await this.makeRequest("/auth/send-verification-otp", {
      method: "POST",
      body: JSON.stringify({ mobile }),
    });
    return response;
  }

  // Verify mobile number with OTP
  async verifyMobile(mobile, otp) {
    const response = await this.makeRequest("/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ mobile, otp }),
    });
    return response;
  }

  // Link a verified mobile to the logged-in user (Google/Apple / missing-phone gate)
  async attachMobile(mobile, otp) {
    const response = await this.makeRequest("/auth/attach-mobile", {
      method: "POST",
      body: JSON.stringify({ mobile, otp }),
    });
    return response;
  }

  // Upload image to backend Cloudinary service
  async uploadImage(imageFile, category) {
    if (!imageFile || !imageFile.uri) {
      return { success: false, message: "No image file provided" };
    }

    try {
      const formData = new FormData();
      const fileName =
        imageFile.fileName ||
        imageFile.name ||
        `upload_${Date.now()}.jpg`;
      const mimeType =
        imageFile.mimeType || imageFile.type || "image/jpeg";

      formData.append("file", {
        uri: imageFile.uri,
        type: mimeType,
        name: fileName,
      });
      formData.append("category", category);

      const url = `${this.baseURL}/upload`;
      const headers = {};
      if (this.token) {
        headers["Authorization"] = `Bearer ${this.token}`;
      }

      const uploadConfig = { method: "POST", headers, body: formData };

      // Dev: try tunnel first, then local hosts — never hang
      let uploadHosts = [this.baseURL];
      if (typeof __DEV__ !== "undefined" && __DEV__) {
        uploadHosts = uploadHosts.concat(
          Platform.OS === "android"
            ? ["http://10.189.45.249:3001/api", "http://10.0.2.2:3001/api", "http://localhost:3001/api"]
            : ["http://10.189.45.249:3001/api", "http://localhost:3001/api", "http://10.0.2.2:3001/api"]
        );
      }

      let response = null;
      let responseText = "";
      for (const host of uploadHosts) {
        const uploadUrl = `${host}/upload`;
        try {
          console.log(`[Upload] -> ${uploadUrl} (${category})`);
          response = await fetchWithTimeout(uploadUrl, uploadConfig, 30000);
          responseText = await response.text();
          console.log(`[Upload] <- ${uploadUrl} status=${response.status}`);
          const bad =
            responseText.trim().startsWith("<") ||
            responseText.includes("Cloudflare Tunnel error") ||
            response.status === 502 ||
            response.status === 530;
          if (!bad) break;
        } catch (upErr) {
          console.warn(`[Upload] !! ${uploadUrl} failed:`, upErr?.message || upErr);
          response = null;
        }
      }

      if (!response) {
        return {
          success: false,
          message: "Network request failed during upload",
        };
      }

      let data;
      try {
        data = JSON.parse(responseText);
      } catch (e) {
        return {
          success: false,
          message: "Invalid JSON response from upload endpoint",
        };
      }

      if (response.ok && data.success) {
        return {
          success: true,
          url: data.secure_url || data.data?.url,
          data: data.data,
        };
      }

      return {
        success: false,
        message: data.message || "Image upload failed",
      };
    } catch (error) {
      console.error("uploadImage error:", error);
      return {
        success: false,
        message: error.message || "Failed to upload image",
      };
    }
  }

  // Update negotiation offer amount
  async updateNegotiationOffer(threadId, amount, userRole, days = null) {
    const body = { threadId, amount, userRole };
    if (days !== null && days !== undefined) {
      body.days = days;
    }
    const response = await this.makeRequest("/chats/negotiate/update", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return response;
  }

  async updateOffer(threadId, amount, userRole, days = null) {
    return this.updateNegotiationOffer(threadId, amount, userRole, days);
  }

  // Confirm the latest negotiation offer (amount/days must match the latest offer on the server)
  async confirmNegotiationOffer(threadId, amount, days = null) {
    const body = { threadId, amount };
    if (days !== null && days !== undefined) body.days = days;
    return await this.makeRequest("/chats/negotiate/confirm", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  // Full offer history of a chat thread (offers and confirmations, oldest first)
  async getNegotiationHistory(threadId) {
    const response = await this.makeRequest(`/chats/negotiate/history?chatThreadId=${encodeURIComponent(threadId)}`);
    return response?.success ? response.data || [] : [];
  }

  // Signup client
  async signupClient(clientData) {
    const response = await this.makeRequest("/signup/client", {
      method: "POST",
      body: JSON.stringify(clientData),
    });

    if (response.success && response.data && response.data.token) {
      // Set token in the API service instance
      await this.setAuthToken(response.data.token);

      // Store user data without token to avoid duplication
      const { token, ...userData } = response.data;
      await AsyncStorage.setItem("userData", JSON.stringify(userData));
    }

    return response;
  }

  // Signup freelancer
  async signupFreelancer(freelancerData) {
    console.log("Signing up freelancer with data:", freelancerData);

    const response = await this.makeRequest("/signup/freelancer", {
      method: "POST",
      body: JSON.stringify(freelancerData),
    });

    if (response.success && response.data && response.data.token) {
      // Set token in the API service instance
      await this.setAuthToken(response.data.token);

      // Store user data without token to avoid duplication
      const { token, ...userData } = response.data;
      await AsyncStorage.setItem("userData", JSON.stringify(userData));
    }

    return response;
  }

  // Suggest a new service
  async suggestService(suggestedData) {
    return await this.makeRequest("/suggested-services", {
      method: "POST",
      body: JSON.stringify(suggestedData),
    });
  }

  // Auth endpoints
  async login(email, password, device = {}) {
    const response = await this.makeRequest("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, ...device }),
    });

    // Two-factor account on a new device: no session yet, the caller must ask for the code
    if (response.success && response.requiresTwoFactor) {
      return { requiresTwoFactor: true, ...response.data };
    }

    if (response.success && response.data) {
      return this.storeLoginSession(response.data);
    }

    throw new Error("Login failed");
  }

  async verifyLoginTwoFactor(challengeId, code) {
    const response = await this.makeRequest("/auth/login/verify-2fa", {
      method: "POST",
      body: JSON.stringify({ challengeId, code }),
    });

    if (response.success && response.data) {
      return this.storeLoginSession(response.data);
    }

    throw new Error("Verification failed");
  }

  // Persists the session returned by any successful login (password or two-factor)
  async storeLoginSession(loginData) {
    console.log("Login successful, storing user data and token");

    // Set token in the API service instance
    await this.setAuthToken(loginData.token);

    // Store user data without token to avoid duplication
    const { token, ...userData } = loginData;
    await AsyncStorage.setItem("userData", JSON.stringify(userData));

    return loginData;
  }

  // Two-factor authentication settings
  async getTwoFactorStatus() {
    const response = await this.makeRequest("/auth/two-factor");
    return response?.data || null;
  }

  async sendTwoFactorCode(purpose, device = {}) {
    const response = await this.makeRequest("/auth/two-factor/send-code", {
      method: "POST",
      body: JSON.stringify({ purpose, ...device }),
    });
    return response.data;
  }

  async confirmTwoFactor(challengeId, code) {
    const response = await this.makeRequest("/auth/two-factor/confirm", {
      method: "POST",
      body: JSON.stringify({ challengeId, code }),
    });
    return response.data;
  }

  // Login devices ("Manage Trusted Devices")
  async getUserDevices(currentDeviceId) {
    const query = currentDeviceId ? `?deviceId=${encodeURIComponent(currentDeviceId)}` : "";
    const response = await this.makeRequest(`/user/devices${query}`);
    return response?.data || [];
  }

  async removeUserDevice(deviceRecordId) {
    return this.makeRequest(`/user/devices/${deviceRecordId}`, {
      method: "DELETE",
    });
  }

  async googleLogin(idToken) {
    const response = await this.makeRequest("/auth/google", {
      method: "POST",
      body: JSON.stringify({ idToken }),
    });

    if (response.success && response.data) {
      console.log("Google login successful, storing user data and token");

      await this.setAuthToken(response.data.token);

      const { token, ...userData } = response.data;
      await AsyncStorage.setItem("userData", JSON.stringify(userData));

      return response.data;
    }

    throw new Error("Google login failed");
  }

  async appleLogin({ identityToken, fullName, email }) {
    const response = await this.makeRequest("/auth/apple", {
      method: "POST",
      body: JSON.stringify({ identityToken, fullName, email }),
    });

    if (response.success && response.data) {
      await this.setAuthToken(response.data.token);
      const { token, ...userData } = response.data;
      await AsyncStorage.setItem("userData", JSON.stringify(userData));
      return response.data;
    }

    throw new Error(response.message || "Apple login failed");
  }

  async register(userData) {
    const response = await this.makeRequest("/users", {
      method: "POST",
      body: JSON.stringify(userData),
    });

    if (response.success && response.data) {
      return response.data;
    }

    throw new Error("Registration failed");
  }

  async logout() {
    await this.setAuthToken(null);
    await AsyncStorage.multiRemove(["userData", "userProfile"]);
  }

  // Update password
  async updatePassword(currentPassword, newPassword) {
    const response = await this.makeRequest("/auth/update-password", {
      method: "PUT",
      body: JSON.stringify({ currentPassword, newPassword }),
    });

    if (response.success) {
      return response;
    }

    throw new Error(response.message || "Password update failed");
  }

  // Update email
  async updateEmail(newEmail, password) {
    const response = await this.makeRequest("/auth/update-email", {
      method: "PUT",
      body: JSON.stringify({ newEmail, password }),
    });

    if (response.success) {
      // Update stored user data with new email
      if (response.data) {
        await AsyncStorage.setItem("userData", JSON.stringify(response.data));
      }
      return response;
    }

    throw new Error(response.message || "Email update failed");
  }

  // Update mobile
  async updateMobile(newMobile, password) {
    const response = await this.makeRequest("/auth/update-mobile", {
      method: "PUT",
      body: JSON.stringify({ newMobile, password }),
    });

    if (response.success) {
      return response;
    }

    throw new Error(response.message || "Mobile number update failed");
  }

  // User endpoints
  async getCurrentUser() {
    try {
      const userData = await this.makeRequest("/users/me");
      return userData ? userData : null;
    } catch (error) {
      console.error("Error getting current user:", error);
      return null;
    }
  }

  async getUserById(userId) {
    const response = await this.makeRequest(`/users/${userId}`);
    return response.data;
  }

  async updateUser(userId, updateData) {
    const response = await this.makeRequest(`/users/${userId}`, {
      method: "PUT",
      body: JSON.stringify(updateData),
    });
    return response.data;
  }

  // Freelancer endpoints
  async createFreelancerProfile(freelancerData) {
    const payload = { ...freelancerData };
    if (!payload.userId) {
      const stored = await AsyncStorage.getItem("userData");
      const user = stored ? JSON.parse(stored) : null;
      if (user?.id) payload.userId = user.id;
    }
    const response = await this.makeRequest("/freelancers", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return response.data;
  }

  async getFreelancerProfile(userId) {
    try {
      if (!userId) return null;
      const response = await this.makeRequest(`/freelancers/user/${userId}`);
      if (!response || !response.data) return null;
      return { ...response.data, role: "FREELANCER" };
    } catch (error) {
      return null;
    }
  }

  async updateFreelancerProfile(freelancerId, updateData) {
    const response = await this.makeRequest(`/freelancers/${freelancerId}`, {
      method: "PUT",
      body: JSON.stringify(updateData),
    });
    return response.data;
  }

  async getAllFreelancers(page = 1, limit = 10, filters = {}) {
    const queryParams = new URLSearchParams({
      page: page.toString(),
      limit: limit.toString(),
      ...filters,
    });

    const response = await this.makeRequest(`/freelancers?${queryParams}`);
    return response.data;
  }

  // Get freelancer earnings overview
  async getFreelancerEarnings(userId, period = 'All Time') {
    try {
      const response = await this.makeRequest(`/freelancers/user/${userId}/earnings?period=${encodeURIComponent(period)}`);
      return response.data;
    } catch (error) {
      console.error(`Failed to fetch freelancer earnings: ${error.message}`);
      return null;
    }
  }

  // Get freelancer orders overview
  async getFreelancerOrders(userId, period = 'All Time') {
    try {
      const response = await this.makeRequest(`/freelancers/user/${userId}/orders?period=${encodeURIComponent(period)}`);
      return response.data;
    } catch (error) {
      console.error(`Failed to fetch freelancer orders: ${error.message}`);
      return null;
    }
  }

  // Get freelancer stats overview
  async getFreelancerStats(userId, period = 'All Time') {
    try {
      const response = await this.makeRequest(`/freelancers/user/${userId}/stats?period=${encodeURIComponent(period)}`);
      return response.data;
    } catch (error) {
      console.error(`Failed to fetch freelancer stats: ${error.message}`);
      return null;
    }
  }

  // Get leaderboard data
  async getLeaderboard(scope = "india", userId, limit = 50) {
    try {
      const queryParams = new URLSearchParams({
        scope,
        userId,
        limit: limit.toString(),
      });

      const response = await this.makeRequest(
        `/freelancers/leaderboard?${queryParams}`
      );
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch leaderboard: ${error.message}`);
    }
  }

  // Client endpoints
  async createClientProfile(clientData) {
    const payload = { ...clientData };
    if (!payload.userId) {
      const stored = await AsyncStorage.getItem("userData");
      const user = stored ? JSON.parse(stored) : null;
      if (user?.id) payload.userId = user.id;
    }
    const response = await this.makeRequest("/clients", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return response.data;
  }

  async getClientProfile(userId) {
    try {
      if (!userId) return null;
      const response = await this.makeRequest(`/clients/user/${userId}`);
      if (!response || !response.data) return null;
      return { ...response.data, role: "CLIENT" };
    } catch (error) {
      return null;
    }
  }

  async updateClientProfile(clientId, updateData) {
    const response = await this.makeRequest(`/clients/${clientId}`, {
      method: "PUT",
      body: JSON.stringify(updateData),
    });
    return response.data;
  }

  // ==================== JOB MANAGEMENT ====================

  // ==================== REVIEW MANAGEMENT ====================

  // Get reviews for a user
  async getReviewsByUserId(userId) {
    try {
      const response = await this.makeRequest(`/reviews/user/${userId}`);
      return response.data || response || [];
    } catch (error) {
      console.warn("Failed to fetch reviews by user ID:", error.message);
      return [];
    }
  }

  async getReviewsForUser(userId) {
    return this.getReviewsByUserId(userId);
  }

  // Get review statistics
  async getReviewStats(userId) {
    try {
      const response = await this.makeRequest(`/reviews/stats/${userId}`);
      return response.data || response || null;
    } catch (error) {
      console.warn("Failed to fetch review stats:", error.message);
      return null;
    }
  }

  // Create a review
  async createReview(reviewData) {
    try {
      const response = await this.makeRequest("/reviews", {
        method: "POST",
        body: JSON.stringify(reviewData),
      });
      return response;
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // Update a review
  async updateReview(reviewId, reviewData) {
    try {
      const response = await this.makeRequest(`/reviews/${reviewId}`, {
        method: "PUT",
        body: JSON.stringify(reviewData),
      });
      return response;
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // Delete a review
  async deleteReview(reviewId) {
    try {
      const response = await this.makeRequest(`/reviews/${reviewId}`, {
        method: "DELETE",
      });
      return response;
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // Create a new job
  async createJob(jobData) {
    try {
      const response = await this.makeRequest("/jobs", {
        method: "POST",
        body: JSON.stringify(jobData),
      });
      return response.data;
    } catch (error) {
      throw error;
    }
  }

  // Extend application deadline by +24 hours
  async extendApplicationDeadline(jobId) {
    try {
      const response = await this.makeRequest(`/jobs/${jobId}/extend-deadline`, {
        method: "POST",
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to extend application deadline: ${error.message}`);
    }
  }

  // Update physical job progress (TRAVELLING, ARRIVED, REQUEST_OTP, VERIFY_OTP)
  async updatePhysicalJobProgress(jobId, action, payload = {}) {
    try {
      const response = await this.makeRequest(`/jobs/${jobId}/progress`, {
        method: "POST",
        body: JSON.stringify({ action, ...payload }),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to update job progress: ${error.message}`);
    }
  }

  // Submit digital work preview
  async submitDigitalWork(jobId, workData) {
    try {
      const response = await this.makeRequest(`/jobs/${jobId}/work-submission`, {
        method: "POST",
        body: JSON.stringify({ type: "SUBMIT", ...workData }),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to submit work: ${error.message}`);
    }
  }

  // Respond to digital work (ACCEPT or REQUEST_REVISION)
  async respondToDigitalWork(jobId, decision, notes = "") {
    try {
      const response = await this.makeRequest(`/jobs/${jobId}/work-submission`, {
        method: "POST",
        body: JSON.stringify({ type: "RESPOND", decision, notes }),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to respond to work: ${error.message}`);
    }
  }

  // Respond to work submission attachment message (ACCEPT or REVISE_REQUESTED)
  async respondToWorkSubmissionMessage(messageId, decision, revisionNotes = "") {
    try {
      const response = await this.makeRequest(`/chats/message/work-submission/respond`, {
        method: "POST",
        body: JSON.stringify({ messageId, decision, revisionNotes }),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to respond to submission: ${error.message}`);
    }
  }

  // Request scope mismatch price change
  async requestScopePriceChange(jobId, requestedAmount, reason) {
    try {
      const response = await this.makeRequest(`/jobs/${jobId}/price-change`, {
        method: "POST",
        body: JSON.stringify({ type: "REQUEST", requestedAmount, reason }),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to request price change: ${error.message}`);
    }
  }

  // Respond to scope mismatch price change (accept boolean)
  async respondToScopePriceChange(jobId, accept) {
    try {
      const response = await this.makeRequest(`/jobs/${jobId}/price-change`, {
        method: "POST",
        body: JSON.stringify({ type: "RESPOND", accept }),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to respond to price change: ${error.message}`);
    }
  }

  // Get all jobs with filters
  async getAllJobs(filters = {}) {
    try {
      const queryParams = new URLSearchParams(filters).toString();
      const response = await this.makeRequest(
        `/jobs${queryParams ? `?${queryParams}` : ""}`
      );
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch jobs: ${error.message}`);
    }
  }

  // Get all jobs categorized by priority levels (Immediate, High, Standard)
  async getAllJobsCategorizedByPriority(filters = {}) {
    try {
      // Remove undefined/null values
      const cleanFilters = Object.entries(filters).reduce(
        (acc, [key, value]) => {
          if (value !== undefined && value !== null && value !== "") {
            acc[key] = value;
          }
          return acc;
        },
        {}
      );

      const queryParams = new URLSearchParams(cleanFilters).toString();
      const response = await this.makeRequest(
        `/jobs/categorized/priority${queryParams ? `?${queryParams}` : ""}`
      );

      // console.log("Categorized jobs response:", response);

      // Add All jobs array for wheel filtering
      const categorizedJobs = response.data;
      const allJobs = [
        ...(categorizedJobs.Immediate || []),
        ...(categorizedJobs.High || []),
        ...(categorizedJobs.Standard || [])
      ];

      return {
        ...categorizedJobs,
        All: allJobs // Add combined array for "All Jobs" filter
      };
    } catch (error) {
      console.error("Error fetching categorized jobs:", error);
      throw new Error(`Failed to fetch categorized jobs: ${error.message}`);
    }
  }

  // Get job by ID
  async getJobById(jobId) {
    try {
      const response = await this.makeRequest(`/jobs/${jobId}`);
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch job: ${error.message}`);
    }
  }

  // Get jobs by client ID
  async getJobsByClientId(clientId, page = 1, limit = 10, status = null) {
    try {
      const queryParams = new URLSearchParams({
        page: page.toString(),
        limit: limit.toString(),
        ...(status && { status }),
      }).toString();

      const response = await this.makeRequest(
        `/jobs/client/${clientId}?${queryParams}`
      );
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch client jobs: ${error.message}`);
    }
  }

  // Get ongoing jobs by client ID (for ClientHome screen)
  async getOngoingJobsByClientId(clientId) {
    try {
      const response = await this.makeRequest(
        `/jobs/client/${clientId}/ongoing`
      );
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch ongoing jobs: ${error.message}`);
    }
  }

  // Get jobs by freelancer ID
  async getJobsByFreelancerId(
    freelancerId,
    page = 1,
    limit = 10,
    status = null
  ) {
    try {
      const queryParams = new URLSearchParams({
        page: page.toString(),
        limit: limit.toString(),
        freelancerId: freelancerId,
        ...(status && { status }),
      }).toString();

      const response = await this.makeRequest(
        `/jobs?${queryParams}`
      );
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch freelancer jobs: ${error.message}`);
    }
  }

  // Get jobs by status
  async getJobsByStatus(status, page = 1, limit = 10, filters = {}) {
    try {
      const queryParams = new URLSearchParams({
        page: page.toString(),
        limit: limit.toString(),
        ...filters,
      }).toString();

      const response = await this.makeRequest(
        `/jobs/status/${status}?${queryParams}`
      );
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch jobs by status: ${error.message}`);
    }
  }

  // Update job
  async updateJob(jobId, jobData) {
    try {
      const response = await this.makeRequest(`/jobs/${jobId}`, {
        method: "PUT",
        body: JSON.stringify(jobData),
      });
      return response; // Return full response to include wallet update info
    } catch (error) {
      throw new Error(`Failed to update job: ${error.message}`);
    }
  }

  // Assign freelancer to job
  async assignFreelancerToJob(jobId, freelancerId) {
    try {
      const response = await this.makeRequest(`/jobs/${jobId}/assign`, {
        method: "POST",
        body: JSON.stringify({ freelancerId }),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to assign freelancer: ${error.message}`);
    }
  }

  // Update job status
  async updateJobStatus(jobId, status) {
    try {
      const response = await this.makeRequest(`/jobs/${jobId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to update job status: ${error.message}`);
    }
  }

  // Delete job
  async deleteJob(jobId) {
    try {
      const response = await this.makeRequest(`/jobs/${jobId}`, {
        method: "DELETE",
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to delete job: ${error.message}`);
    }
  }

  // Get job statistics
  async getJobStats(clientId) {
    try {
      const response = await this.makeRequest(`/jobs/stats/${clientId}`);
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch job stats: ${error.message}`);
    }
  }

  // ==================== REVIEWS ====================

  // Get reviews for a user
  async getReviewsByUserId(userId, reviewType = null) {
    try {
      let url = `/reviews/user/${userId}`;
      if (reviewType) {
        url += `?type=${reviewType}`;
      }
      const response = await this.makeRequest(url);
      return Array.isArray(response?.data) ? response.data : response;
    } catch (error) {
      throw new Error(`Failed to fetch reviews: ${error.message}`);
    }
  }

  // Get review statistics for a user
  async getReviewStats(userId, reviewType = null) {
    try {
      let url = `/reviews/stats/${userId}`;
      if (reviewType) {
        url += `?type=${reviewType}`;
      }
      const response = await this.makeRequest(url);
      return response.data || response;
    } catch (error) {
      throw new Error(`Failed to fetch review statistics: ${error.message}`);
    }
  }

  // Get reviews given by a user (where user is the reviewer)
  async getReviewsGivenByUserId(userId) {
    try {
      const response = await this.makeRequest(`/reviews/given/${userId}`);
      return response.data || response || [];
    } catch (error) {
      console.warn("Failed to fetch reviews given:", error.message);
      return [];
    }
  }

  // Get review statistics for reviews given by a user
  async getReviewStatsGiven(userId) {
    try {
      const response = await this.makeRequest(`/reviews/given-stats/${userId}`);
      return response.data || response || null;
    } catch (error) {
      console.warn("Failed to fetch review stats given:", error.message);
      return null;
    }
  }

  // Message endpoints
  async sendMessage(messageData) {
    const response = await this.makeRequest("/messages", {
      method: "POST",
      body: JSON.stringify(messageData),
    });
    return response.data;
  }

  async getMessagesBetweenUsers(userId1, userId2, page = 1, limit = 50) {
    const response = await this.makeRequest(
      `/messages/conversation/${userId1}/${userId2}?page=${page}&limit=${limit}`
    );
    return response.data;
  }

  async getFreelancerConversations(freelancerId, page = 1, limit = 20) {
    const response = await this.makeRequest(
      `/chats/conversations/freelancer/${freelancerId}?page=${page}&limit=${limit}`
    );
    return response.data;
  }

  async getClientConversations(clientId, page = 1, limit = 20) {
    const response = await this.makeRequest(
      `/chats/conversations/client/${clientId}?page=${page}&limit=${limit}`
    );
    return response.data;
  }

  async getUserConversations(userId, page = 1, limit = 20) {
    try {
      const userRes = await this.getCurrentUser();
      const role = userRes?.role || userRes?.data?.role;

      if (role === 'CLIENT') {
        const clientRes = await this.getClientProfile(userId);
        const clientId = clientRes?.id || clientRes?.data?.id;
        if (clientId) {
          return await this.getClientConversations(clientId, page, limit);
        }
      } else {
        const freelancerRes = await this.getFreelancerProfile(userId);
        const freelancerId = freelancerRes?.id || freelancerRes?.data?.id;
        if (freelancerId) {
          return await this.getFreelancerConversations(freelancerId, page, limit);
        }
      }
      return [];
    } catch (error) {
      console.error('Failed to fetch user conversations:', error);
      throw error;
    }
  }

  async markMessagesAsRead(senderId, receiverId) {
    const response = await this.makeRequest("/chats/mark-read", {
      method: "POST",
      body: JSON.stringify({ senderId, receiverId }),
    });
    return response.data;
  }

  // Statistics endpoints
  async getUserStats() {
    const response = await this.makeRequest("/stats/users");
    return response.data;
  }

  async getJobStats() {
    const response = await this.makeRequest("/stats/jobs");
    return response.data;
  }

  // Service endpoints
  // Returns services with structure: { id, name, category, description, imageUrl, isActive, showOnHome, homeOrder, createdAt, updatedAt }
  async getAllServices(category = null, isActive = true) {
    const queryParams = new URLSearchParams();
    if (category) queryParams.append("category", category);
    if (isActive !== undefined) queryParams.append("isActive", isActive);

    const response = await this.makeRequest(
      `/services?${queryParams.toString()}`
    );
    return response.data;
  }

  async getServicesByCategory(category) {
    const response = await this.makeRequest(`/services/category/${category}`);
    return response.data;
  }

  // Services the admin picked for the home page, in the admin order.
  // Returns an empty list when no service is marked for the home page.
  async getHomepageServices() {
    const response = await this.makeRequest("/services?homepage=true");
    return response.data;
  }

  async getServiceById(serviceId) {
    const response = await this.makeRequest(`/services/${serviceId}`);
    return response.data;
  }

  // Resolve freelancer's selectedServices (handles IDs, suggested:<id>, names, and objects)
  async loadServicesFromSelected(rawSelectedServices) {
    const parseArray = (value) => {
      if (!value) return [];
      if (Array.isArray(value)) return value.filter(Boolean);
      if (typeof value === "object" && value !== null) {
        if (value.selectedServices !== undefined) return parseArray(value.selectedServices);
        if (value.selected_services !== undefined) return parseArray(value.selected_services);
        if (value.freelancer?.selectedServices !== undefined) return parseArray(value.freelancer.selectedServices);
        if (value.freelancer?.selected_services !== undefined) return parseArray(value.freelancer.selected_services);
        if (value.services !== undefined) return parseArray(value.services);
      }
      if (typeof value === "string") {
        try {
          const parsed = JSON.parse(value);
          if (Array.isArray(parsed)) return parsed.filter(Boolean);
          if (typeof parsed === "string") return parseArray(parsed);
          return parsed ? [parsed] : [];
        } catch {
          return value ? [value] : [];
        }
      }
      return [];
    };

    const items = parseArray(rawSelectedServices);

    let catalog = [];
    let catalogMap = new Map();
    try {
      catalog = await this.getAllServices(null, undefined);
      if (Array.isArray(catalog)) {
        catalog.forEach((s) => {
          if (s?.id) catalogMap.set(String(s.id), s);
          if (s?.name) catalogMap.set(String(s.name).toLowerCase().trim(), s);
        });
      }
    } catch (err) {
      console.warn("Could not load full service catalog for lookup:", err.message);
    }

    if (!items.length) return [];

    const results = await Promise.all(
      items.map(async (item) => {
        if (!item) return null;

        // Item is already a service object
        if (typeof item === "object" && item.name) {
          return {
            id: item.id || item.name,
            name: item.name,
            category: item.category || "FREELANCE",
            description: item.description || "",
            imageUrl: item.imageUrl || item.image || null,
            price: item.price || item.startingPrice || 0,
          };
        }

        const rawId = typeof item === "object" ? (item.id || item.name) : String(item).trim();
        if (!rawId) return null;

        // Lookup in catalog map by ID or case-insensitive name
        if (catalogMap.has(rawId)) return catalogMap.get(rawId);
        if (catalogMap.has(rawId.toLowerCase())) return catalogMap.get(rawId.toLowerCase());

        // Try API fetch by ID
        try {
          const fetched = await this.getServiceById(rawId);
          if (fetched && !fetched.isMissing) return fetched;
        } catch (err) {
          console.warn(`Failed to fetch service by ID ${rawId}:`, err.message);
        }

        // Check if rawId is a UUID or suggested ID
        const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId) || rawId.startsWith("suggested:");

        const displayName = isUUID
          ? (typeof item === "object" && item.name ? item.name : "Service")
          : (typeof item === "string" ? item : (item.name || "Service"));

        // Fallback object so service is not lost
        return {
          id: rawId,
          name: displayName,
          category: "FREELANCE",
          description: "",
          imageUrl: typeof item === "object" ? (item.imageUrl || item.image || null) : null,
          price: typeof item === "object" ? (item.price || item.startingPrice || 0) : 0,
        };
      })
    );

    return results.filter(Boolean);
  }

  async createService(serviceData) {
    const response = await this.makeRequest("/services", {
      method: "POST",
      body: JSON.stringify(serviceData),
    });
    return response.data;
  }

  async updateService(serviceId, updateData) {
    const response = await this.makeRequest(`/services/${serviceId}`, {
      method: "PUT",
      body: JSON.stringify(updateData),
    });
    return response.data;
  }

  async deleteService(serviceId) {
    const response = await this.makeRequest(`/services/${serviceId}`, {
      method: "DELETE",
    });
    return response.data;
  }

  async seedServices() {
    const response = await this.makeRequest("/services/seed", {
      method: "POST",
    });
    return response.data;
  }

  // ==================== USER PROFILE MANAGEMENT ====================

  // Get user profile with updated data
  async getUserProfile(userId) {
    try {
      const response = await this.makeRequest(`/users/${userId}`);
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch user profile: ${error.message}`);
    }
  }

  // Get client profile by user ID
  async getClientProfile(userId) {
    try {
      const response = await this.makeRequest(`/clients/user/${userId}`);
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch client profile: ${error.message}`);
    }
  }

  // Get freelancer profile by user ID
  async getFreelancerProfile(userId) {
    try {
      const response = await this.makeRequest(`/freelancers/user/${userId}`);
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch freelancer profile: ${error.message}`);
    }
  }

  // Update user profile
  async updateUserProfile(userId, userData) {
    try {
      const response = await this.makeRequest(`/users/${userId}`, {
        method: "PUT",
        body: JSON.stringify(userData),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to update user profile: ${error.message}`);
    }
  }

  // Get complete profile data with user information
  async getCompleteProfile(userId) {
    try {
      const user = await this.getUserProfile(userId);
      let profileData = null;

      if (user.role === "FREELANCER") {
        try {
          profileData = await this.getFreelancerProfile(userId);
        } catch (error) {
          console.log("No freelancer profile found");
        }
      } else if (user.role === "CLIENT") {
        try {
          profileData = await this.getClientProfile(userId);
        } catch (error) {
          console.log("No client profile found");
        }
      }

      return {
        user,
        profile: profileData,
        // Merge user and profile data for easier access
        ...(profileData && { ...profileData }),
        fullName: user.fullName,
        email: user.email,
        role: user.role,
      };
    } catch (error) {
      throw new Error(`Failed to fetch complete profile: ${error.message}`);
    }
  }

  // Update user availability status
  async updateUserAvailability(roleId, role, isAvailable) {
    try {
      if (role === "FREELANCER") {
        const freelancerProfile = await this.getFreelancerProfile(roleId);
        if (freelancerProfile) {
          return await this.updateFreelancerProfile(freelancerProfile.id, {
            currentlyAvailable: isAvailable,
          });
        }
      } else if (role === "CLIENT") {
        const clientProfile = await this.getClientProfile(roleId);
        if (clientProfile) {
          return await this.updateClientProfile(clientProfile.id, {
            currentlyAvailable: isAvailable,
          });
        }
      }

      throw new Error("No profile found to update");
    } catch (error) {
      throw new Error(`Failed to update availability: ${error.message}`);
    }
  }

  // Error handling helper
  handleApiError(error) {
    console.error("API Error:", error);

    if (error.message.includes("Network request failed")) {
      throw new Error("Network error. Please check your internet connection.");
    }

    if (error.message.includes("401")) {
      throw new Error("Authentication failed. Please login again.");
    }

    if (error.message.includes("404")) {
      throw new Error("Resource not found.");
    }

    if (error.message.includes("500")) {
      throw new Error("Server error. Please try again later.");
    }

    throw error;
  }

  // ==================== FILE UPLOAD ====================

  // Upload file (image) to server
  async uploadFile(fileUri, fileName, fileType = "image") {
    try {
      const formData = new FormData();
      formData.append("file", {
        uri: fileUri,
        name: fileName,
        type: `image/${fileType}`,
      });

      // FormData must not go through the global fetch (Expo winter fetch rejects
      // {uri} parts) and must not set Content-Type manually — native sets the boundary.
      const response = await fetchWithTimeout(
        `${this.baseURL}/uploads`,
        {
          method: "POST",
          body: formData,
          headers: {
            ...(this.token && { Authorization: `Bearer ${this.token}` }),
          },
        },
        60000
      );

      if (!response.ok) {
        throw new Error(`Upload failed: ${response.status}`);
      }

      const data = await response.json();
      return data.data.url; // Return the uploaded file URL
    } catch (error) {
      console.error("File upload error:", error);
      throw new Error(`File upload failed: ${error.message}`);
    }
  }

  // ==================== WALLET MANAGEMENT ====================

  // Get client wallet information
  async getClientWallet(userId) {
    try {
      const response = await this.makeRequest(`/clients/user/${userId}/wallet`);
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch wallet information: ${error.message}`);
    }
  }

  // Get client payment history
  async getClientPaymentHistory(userId, page = 1, limit = 20, status = null) {
    try {
      const queryParams = new URLSearchParams({
        page: page.toString(),
        limit: limit.toString(),
        ...(status && { status }),
      }).toString();

      const response = await this.makeRequest(
        `/clients/user/${userId}/payment-history?${queryParams}`
      );
      return response.data;
    } catch (error) {
      throw new Error(`Failed to fetch payment history: ${error.message}`);
    }
  }

  // Create payment record
  async createPaymentRecord(paymentData) {
    try {
      const response = await this.makeRequest("/payments", {
        method: "POST",
        body: JSON.stringify(paymentData),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to create payment record: ${error.message}`);
    }
  }

  // Update payment status
  async updatePaymentStatus(paymentId, status, transactionId = null) {
    try {
      const response = await this.makeRequest(`/payments/${paymentId}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          status,
          ...(transactionId && { transactionId }),
        }),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to update payment status: ${error.message}`);
    }
  }

  // ==================== ENHANCED WALLET API ====================

  // Get current client wallet information (using auth token)
  async getClientWalletInfo() {
    try {
      const response = await this.makeRequest("/wallet/balance");
      if (response && response.success && response.data) {
        return { success: true, data: response.data.client };
      }
      return response;
    } catch (error) {
      // Session expiry is handled globally — don't wrap/noise further
      if (error?.isAuthError) {
        throw error;
      }
      console.error("Wallet info fetch error:", error);
      throw new Error(`Failed to fetch client wallet info: ${error.message}`);
    }
  }

  // Get freelancer wallet information
  async getFreelancerWalletInfo() {
    try {
      const response = await this.makeRequest("/wallet/balance");
      if (response && response.success && response.data) {
        return { success: true, data: response.data.freelancer };
      }
      return response;
    } catch (error) {
      if (error?.isAuthError) {
        throw error;
      }
      throw new Error(
        `Failed to fetch freelancer wallet info: ${error.message}`
      );
    }
  }

  // Get wallet transaction history with job details & wallet snapshot
  async getWalletTransactions(userType = null, page = 1, limit = 20) {
    try {
      const params = new URLSearchParams();
      if (userType) params.append("userType", userType);
      params.append("page", page.toString());
      params.append("limit", limit.toString());

      const response = await this.makeRequest(`/wallet/transactions?${params.toString()}`);
      return response;
    } catch (error) {
      if (error?.isAuthError) {
        throw error;
      }
      console.error("Wallet transaction history error:", error);
      throw new Error(`Failed to fetch wallet transactions: ${error.message}`);
    }
  }

  // Create payment order on the active gateway (Razorpay or Cashfree).
  // Accepts either an options object or legacy (amount, description, type) args.
  async createPaymentOrder(amountOrOptions, description = "", type = "WALLET_DEPOSIT") {
    try {
      const payload =
        amountOrOptions && typeof amountOrOptions === "object"
          ? amountOrOptions
          : { amount: amountOrOptions, description, type };

      const response = await this.makeRequest("/payments/create-order", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      return response;
    } catch (error) {
      throw new Error(`Failed to create payment order: ${error.message}`);
    }
  }

  // Verify payment for the active gateway (Razorpay or Cashfree payload)
  async verifyPayment(paymentData) {
    try {
      const response = await this.makeRequest("/payments/verify-payment", {
        method: "POST",
        body: JSON.stringify(paymentData),
      });
      return response;
    } catch (error) {
      throw new Error(`Failed to verify payment: ${error.message}`);
    }
  }

  // Request freelancer withdrawal
  async requestWithdrawal(amount, paymentDetails = {}) {
    try {
      const response = await this.makeRequest("/wallet/freelancer/withdraw", {
        method: "POST",
        body: JSON.stringify({ amount, paymentDetails }),
      });
      return response;
    } catch (error) {
      throw new Error(`Failed to request withdrawal: ${error.message}`);
    }
  }

  // ==================== WITHDRAWAL REQUESTS ====================

  // Create a new withdrawal request
  async createWithdrawalRequest(amount, bankDetails = null) {
    try {
      const response = await this.makeRequest("/withdrawals", {
        method: "POST",
        body: JSON.stringify({ amount, bankDetails }),
      });
      return response;
    } catch (error) {
      throw new Error(`Failed to create withdrawal request: ${error.message}`);
    }
  }

  // Get withdrawal requests for the authenticated freelancer
  async getMyWithdrawalRequests(page = 1, limit = 10) {
    try {
      const response = await this.makeRequest(
        `/withdrawals?page=${page}&limit=${limit}`
      );
      return response;
    } catch (error) {
      throw new Error(`Failed to fetch withdrawal requests: ${error.message}`);
    }
  }

  // Get specific withdrawal request by ID
  async getWithdrawalRequestById(requestId) {
    try {
      const response = await this.makeRequest(`/withdrawals/${requestId}`);
      return response;
    } catch (error) {
      throw new Error(`Failed to fetch withdrawal request: ${error.message}`);
    }
  }

  // Get client transaction history
  async getClientTransactionHistory(page = 1, limit = 20) {
    try {
      const response = await this.makeRequest(
        `/wallet/transactions?page=${page}&limit=${limit}&userType=CLIENT`
      );
      return response;
    } catch (error) {
      throw new Error(
        `Failed to fetch client transaction history: ${error.message}`
      );
    }
  }

  // Get freelancer transaction history
  async getFreelancerTransactionHistory(page = 1, limit = 20) {
    try {
      const response = await this.makeRequest(
        `/wallet/transactions?page=${page}&limit=${limit}&userType=FREELANCER`
      );
      return response;
    } catch (error) {
      throw new Error(
        `Failed to fetch freelancer transaction history: ${error.message}`
      );
    }
  }

  // Get transaction by ID
  async getTransactionById(transactionId) {
    try {
      const response = await this.makeRequest(
        `/wallet/transactions/${transactionId}`
      );
      return response;
    } catch (error) {
      throw new Error(`Failed to fetch transaction: ${error.message}`);
    }
  }

  // Get job payment status
  async getJobPaymentStatus(jobId) {
    try {
      const response = await this.makeRequest(
        `/wallet/jobs/${jobId}/payment-status`
      );
      return response;
    } catch (error) {
      throw new Error(`Failed to fetch job payment status: ${error.message}`);
    }
  }

  // Process job payment (for freelancers when completing jobs)
  async processJobPayment(jobId) {
    try {
      const response = await this.makeRequest(
        `/wallet/jobs/${jobId}/process-payment`,
        {
          method: "POST",
        }
      );
      return response;
    } catch (error) {
      throw new Error(`Failed to process job payment: ${error.message}`);
    }
  }

  // ==================== JOB BOOKMARKS ====================

  // Toggle job bookmark
  async toggleJobBookmark(jobId) {
    try {
      const response = await this.makeRequest(
        `/bookmarks/jobs/${jobId}/toggle`,
        {
          method: "POST",
        }
      );
      return response;
    } catch (error) {
      throw new Error(`Failed to toggle job bookmark: ${error.message}`);
    }
  }

  // Check if job is bookmarked
  async isJobBookmarked(jobId) {
    try {
      const response = await this.makeRequest(
        `/bookmarks/jobs/${jobId}/status`
      );
      return response;
    } catch (error) {
      throw new Error(`Failed to check bookmark status: ${error.message}`);
    }
  }

  // Get user's bookmarked jobs
  async getBookmarkedJobs(page = 1, limit = 10) {
    try {
      const response = await this.makeRequest(
        `/bookmarks/jobs?page=${page}&limit=${limit}`
      );
      return response.data;
    } catch (error) {
      throw new Error(`Failed to get bookmarked jobs: ${error.message}`);
    }
  }

  // Add job bookmark
  async addJobBookmark(jobId) {
    try {
      const response = await this.makeRequest(`/bookmarks/jobs/${jobId}`, {
        method: "POST",
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to bookmark job: ${error.message}`);
    }
  }

  // Remove job bookmark
  async removeJobBookmark(jobId) {
    try {
      const response = await this.makeRequest(`/bookmarks/jobs/${jobId}`, {
        method: "DELETE",
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to remove bookmark: ${error.message}`);
    }
  }

  async getUserBankDetails() {
    try {
      const response = await this.makeRequest("/bank-details");
      // The API wraps the saved account in { success, data }; return just the account (or null)
      return response?.success ? response.data || null : null;
    } catch (error) {
      throw new Error(`Failed to get bank details: ${error.message}`);
    }
  }

  async updateBankDetails(data) {
    try {
      const response = await this.makeRequest("/bank-details", {
        method: "POST",
        body: JSON.stringify(data),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to update bank details: ${error.message}`);
    }
  }

  async getOffersData(jobId) {
    try {
      const url = jobId ? `/cashback-offers?jobId=${jobId}` : "/cashback-offers";
      const response = await this.makeRequest(url);
      return response;
    } catch (error) {
      throw new Error(`Failed to get offers data: ${error.message}`);
    }
  }

  async updateOfferData(data) {
    try {
      const response = await this.makeRequest("/cashback-offers", {
        method: "POST",
        body: JSON.stringify(data),
      });
      return response.data;
    } catch (error) {
      throw new Error(`Failed to update offer data: ${error.message}`);
    }
  }

  async applyCoupon(jobId, offerId) {
    try {
      const response = await this.makeRequest("/cashback-offers/apply", {
        method: "POST",
        body: JSON.stringify({ jobId, offerId }),
      });
      return response;
    } catch (error) {
      throw new Error(`Failed to apply coupon: ${error.message}`);
    }
  }

  async removeCoupon(jobId) {
    try {
      const response = await this.makeRequest("/cashback-offers/remove", {
        method: "POST",
        body: JSON.stringify({ jobId }),
      });
      return response;
    } catch (error) {
      throw new Error(`Failed to remove coupon: ${error.message}`);
    }
  }

  async getOfferCards() {
    try {
      const response = await this.makeRequest("/offer-cards");
      return response?.data?.cards || [];
    } catch (error) {
      if (error?.isAuthError) throw error;
      console.warn("Offer cards unavailable:", error?.message);
      return [];
    }
  }

  async claimOfferCard(offerId) {
    try {
      const response = await this.makeRequest("/offer-cards/claim", {
        method: "POST",
        body: JSON.stringify({ offerId }),
      });
      return response;
    } catch (error) {
      throw new Error(`Failed to claim offer: ${error.message}`);
    }
  }

  loadImageURI = (uri) => {
    if (!Boolean(uri)) {
      return null;
    } else if (typeof uri !== "string") {
      return null;
    }

    // Clean up broken Cloudinary overlay transformations (l_text) if present in old or new URLs
    let cleanUri = uri;
    if (cleanUri.includes("res.cloudinary.com") && (cleanUri.includes("l_text") || cleanUri.includes("l_text%3A"))) {
      cleanUri = cleanUri.replace(/\/upload\/[^/]*l_text[^/]*\//, "/upload/");
    }

    if (cleanUri.startsWith("http://") || cleanUri.startsWith("https://")) {
      return cleanUri; // Return remote URL as is
    } else if (
      cleanUri.startsWith("file://") ||
      cleanUri.startsWith("content://") ||
      cleanUri.startsWith("ph://") ||
      cleanUri.startsWith("assets-library://")
    ) {
      return cleanUri; // Local / device media URIs
    } else if (cleanUri.startsWith("/")) {
      if (this.baseURL.endsWith("/api") && cleanUri.startsWith("/api/")) {
        const rootBase = this.baseURL.replace(/\/api\/?$/, "");
        return `${rootBase}${cleanUri}`;
      }
      return `${this.baseURL}${cleanUri}`; // Convert relative path to absolute URL
    } else if (cleanUri.trim().length > 0) {
      const trimmed = cleanUri.trim();
      if (this.baseURL.endsWith("/api") && trimmed.startsWith("api/")) {
        const rootBase = this.baseURL.replace(/\/api\/?$/, "");
        return `${rootBase}/${trimmed}`;
      }
      return `${this.baseURL}/${trimmed}`;
    } else {
      console.error("Invalid URI format:", uri);
      return null; // Return null for invalid URIs
    }
  };

  /**
   * Upload an image asset to the server
   * @param {{ file: File | Blob, name: string, size: number }} asset
   * @param {"client_profile_photos" | "freelancer_profile_photos" | "client_cover_photos" | "freelancer_cover_photos" | "freelancer_portfolios" | "job_portfolios"} category
   * @returns {Promise<{ success: true, url: string, filename: string } | { success: false, error: string }>}
   */
  async uploadImage(asset, category) {
    try {
      console.log({ asset });

      if (!asset?.uri) throw new Error("Invalid asset: no URI.");
      if (!CATEGORIES.includes(category)) throw new Error("Invalid category.");

      const formData = new FormData();
      formData.append("file", {
        uri: asset.uri,
        type: asset.mimeType || "image/jpeg",
        name: asset.fileName || "upload.jpg",
      });

      formData.append("category", category);

      // Uploads wait for the server's Cloudinary round trip (originals + watermarked copy), so allow longer than 30s
      const postUpload = async (url, timeoutMs = 120000) => {
        try {
          console.log(`[Upload] -> ${url}`);
          const res = await fetchWithTimeout(
            url,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${this.token}`,
                Accept: "application/json",
                // ⚠️ DO NOT manually set 'Content-Type' for FormData — let fetch handle it
              },
              body: formData,
            },
            timeoutMs
          );
          console.log(`[Upload] <- ${url} status=${res.status}`);
          const json = await res.json();
          return { res, json };
        } catch (upErr) {
          console.warn(`[Upload] !! ${url} failed:`, upErr?.message || upErr);
          return null;
        }
      };

      // Dev fast path: dead tunnel already detected — hit local API first
      const devFastBase =
        this._tunnelFailing && typeof __DEV__ !== "undefined" && __DEV__ && !this.baseURL.includes(":3001")
          ? Platform.OS === "android"
            ? "http://10.0.2.2:3001/api"
            : "http://localhost:3001/api"
          : null;

      let outcome = await postUpload(`${devFastBase || this.baseURL}/upload?category=${category}`);

      // Remember tunnel health (only when the tunnel itself was tried)
      if (typeof __DEV__ !== "undefined" && __DEV__ && !devFastBase) {
        this._tunnelFailing = !outcome || !outcome.res.ok;
      }

      // Dev fallback: dead Cloudflare tunnel (530/HTML/network) -> local API, same as makeRequest
      if ((!outcome || !outcome.res.ok) && typeof __DEV__ !== "undefined" && __DEV__ && !this.baseURL.includes(":3001")) {
        const fbHosts = Platform.OS === "android"
          ? ["http://10.189.45.249:3001/api", "http://10.0.2.2:3001/api", "http://localhost:3001/api"]
          : ["http://10.189.45.249:3001/api", "http://localhost:3001/api", "http://10.0.2.2:3001/api"];
        console.log("[Upload] primary upload failed, trying local fallback hosts...");
        for (const fb of fbHosts) {
          const fbOutcome = await postUpload(`${fb}/upload?category=${category}`, 20000);
          if (fbOutcome && fbOutcome.res.ok) {
            outcome = fbOutcome;
            break;
          }
        }
      }

      if (!outcome) {
        throw new Error("Upload failed: no response from server");
      }

      if (!outcome.res.ok) {
        throw new Error(outcome.json?.message || `Upload failed (HTTP ${outcome.res.status})`);
      }

      const data = outcome.json;

      return {
        success: true,
        url: data.data?.url,
        filename: data.data?.filename,
      };
    } catch (err) {
      console.error("Upload Error:", err);
      return {
        success: false,
        error: err.message,
      };
    }
  }

  // Create additional client profile for existing user
  async createClientProfile(profileData) {
    try {
      const response = await this.makeRequest("/clients", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(profileData),
      });

      if (response.success) {
        return response.data;
      } else {
        throw new Error(response.message || "Failed to create client profile");
      }
    } catch (error) {
      console.error("Create client profile error:", error);
      throw error;
    }
  }

  // Create additional freelancer profile for existing user
  async createFreelancerProfile(profileData) {
    try {
      const response = await this.makeRequest("/freelancers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(profileData),
      });

      if (response.success) {
        return response.data;
      } else {
        throw new Error(response.message || "Failed to create freelancer profile");
      }
    } catch (error) {
      console.error("Create freelancer profile error:", error);
      throw error;
    }
  }

  // Update client profile
  async updateClientProfile(clientId, profileData) {
    try {
      const response = await this.makeRequest(`/clients/${clientId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(profileData),
      });

      if (response.success) {
        return response.data;
      } else {
        throw new Error(response.message || "Failed to update client profile");
      }
    } catch (error) {
      console.error("Update client profile error:", error);
      throw error;
    }
  }

  // Update freelancer profile
  async updateFreelancerProfile(freelancerId, profileData) {
    try {
      const response = await this.makeRequest(`/freelancers/${freelancerId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(profileData),
      });

      if (response.success) {
        return response.data;
      } else {
        throw new Error(response.message || "Failed to update freelancer profile");
      }
    } catch (error) {
      console.error("Update freelancer profile error:", error);
      throw error;
    }
  }

  // ==================== DELETE REQUEST MANAGEMENT ====================

  // Create a delete request
  async createDeleteRequest(reason = null) {
    try {
      const response = await this.makeRequest("/user/delete-requests", {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      return response;
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // Get user's delete request
  async getMyDeleteRequest() {
    try {
      const response = await this.makeRequest("/user/delete-requests/my-request");
      return response;
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // Check delete request status
  async checkDeleteRequestStatus() {
    try {
      const response = await this.makeRequest("/user/delete-requests/my-request");
      if (response && response.success) {
        return {
          success: true,
          data: {
            hasPendingRequest: response.data?.hasPendingRequest ?? false,
            deleteRequest: response.data?.hasPendingRequest ? response.data : null
          }
        };
      }
      return { success: true, data: { hasPendingRequest: false } };
    } catch (error) {
      if (error.message.includes("404")) {
        return { success: true, data: { hasPendingRequest: false } };
      }
      this.handleApiError(error);
    }
  }

  // Update user's delete request
  async updateDeleteRequest(requestId, data) {
    try {
      // Backend doesn't support PUT for individual delete requests yet
      // This is a placeholder for future implementation
      throw new Error("Update not supported yet");
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // Cancel user's delete request
  async cancelDeleteRequest(requestId) {
    try {
      // Backend doesn't support single DELETE yet
      // This is a placeholder for future implementation
      throw new Error("Cancellation not supported yet");
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // Admin: Get all delete requests
  async getAllDeleteRequests(page = 1, limit = 10, status = null) {
    try {
      const queryParams = new URLSearchParams({
        page: page.toString(),
        limit: limit.toString(),
      });

      if (status) {
        queryParams.append('status', status);
      }

      const response = await this.makeRequest(`/admin/delete-requests?${queryParams}`);
      return response;
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // Admin: Update delete request status
  async updateDeleteRequestStatus(requestId, status) {
    try {
      const response = await this.makeRequest(`/admin/delete-requests/${requestId}/status`, {
        method: "PUT",
        body: JSON.stringify({ status }),
      });
      return response;
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // ==================== CONTACT/FEEDBACK MANAGEMENT ====================

  // Submit contact/feedback form
  async submitContactForm(contactData) {
    try {
      // The support route reads the phone number as `mobileNumber`
      const { phone, ...rest } = contactData;
      const response = await this.makeRequest("/support/contact/submit", {
        method: "POST",
        body: JSON.stringify({ ...rest, mobileNumber: phone }),
      });
      return response;
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // Public FAQ list for the Support page
  async getFaqs() {
    const response = await this.makeRequest("/faqs", { skipAuth: true });
    return Array.isArray(response) ? response : [];
  }

  // Get contact status by ticket ID
  async getContactByTicketId(ticketId) {
    try {
      const response = await this.makeRequest(`/contact/ticket/${ticketId}`);
      return response;
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // Notification APIs
  async registerPushToken(userId, userType, token) {
    try {
      const response = await this.makeRequest(`/notifications/register-token`, {
        method: "POST",
        body: JSON.stringify({
          userId,
          userType,
          token,
          platform: Platform.OS
        })
      });
      return response.data;
    } catch (error) {
      // Don't throw error for token registration to avoid blocking app init
      console.warn("Failed to register push token:", error.message);
      return null;
    }
  }

  async getNotifications(userId, page = 1) {
    try {
      const response = await this.makeRequest(`/notifications/${userId}/list?page=${page}`);
      return response; // response already has data, pagination, etc.
    } catch (error) {
      console.warn("Fetch notifications failed:", error.message);
      return { data: [], unreadCount: 0 };
    }
  }

  async markNotificationRead(id) {
    try {
      const response = await this.makeRequest(`/notifications/${id}/read`, {
        method: "PUT"
      });
      return response.data;
    } catch (error) {
      this.handleApiError(error);
    }
  }

  async markAllNotificationsRead(userId) {
    try {
      const response = await this.makeRequest(`/notifications/${userId}/read-all`, {
        method: "PUT"
      });
      return response.data;
    } catch (error) {
      this.handleApiError(error);
    }
  }

  // ==================== DELIVERY ADDRESSES ====================

  async getAddresses() {
    const response = await this.makeRequest("/addresses");
    return Array.isArray(response?.data) ? response.data : [];
  }

  async createAddress(data) {
    const response = await this.makeRequest("/addresses", {
      method: "POST",
      body: JSON.stringify(data),
    });
    return response?.data || null;
  }

  async updateAddress(addressId, data) {
    const response = await this.makeRequest(`/addresses/${addressId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
    return response?.data || null;
  }

  async deleteAddress(addressId) {
    const response = await this.makeRequest(`/addresses/${addressId}`, {
      method: "DELETE",
    });
    return response;
  }

  async markAddressUsed(addressId) {
    const response = await this.makeRequest(`/addresses/${addressId}`, {
      method: "PATCH",
      body: JSON.stringify({ markUsed: true }),
    });
    return response?.data || null;
  }

  async getHomePromos() {
    try {
      const response = await this.makeRequest("/home-promos", { skipAuth: true });
      return response?.data || { banners: [], offers: [], all: [] };
    } catch (error) {
      console.warn("Failed to fetch home promos:", error?.message);
    }
  }

  async requestPriceChange(jobId, requestedAmount, reason, explanation = "") {
    return await this.makeRequest(`/jobs/${jobId}/price-change`, {
      method: "POST",
      body: JSON.stringify({
        type: "REQUEST",
        requestedAmount: Number(requestedAmount),
        reason: String(reason),
        explanation: String(explanation),
      }),
    });
  }

  async respondToPriceChange(jobId, accept) {
    return await this.makeRequest(`/jobs/${jobId}/price-change`, {
      method: "POST",
      body: JSON.stringify({
        type: "RESPOND",
        accept: Boolean(accept),
      }),
    });
  }

  async transcribeAudio(audioUri) {
    try {
      const formData = new FormData();
      formData.append("audio", {
        uri: Platform.OS === "android" ? audioUri : audioUri.replace("file://", ""),
        type: "audio/m4a",
        name: `audio_${Date.now()}.m4a`,
      });

      const response = await this.makeRequest("/transcribe", {
        method: "POST",
        body: formData,
        skipAuth: true,
      });
      return response;
    } catch (error) {
      console.warn("transcribeAudio error:", error);
      throw error;
    }
  }
}

// Create singleton instance
const apiService = new ApiService();

// Initialize on app start
apiService.init();

export default apiService;
