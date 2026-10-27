import mongoose from 'mongoose';

const appVersionPolicySchema = new mongoose.Schema(
  {
    platform: {
      type: String,
      required: true,
      enum: ['android', 'ios'],
      unique: true,
      index: true,
    },
    // Android-specific version comparison
    minimumSupportedVersionCode: {
      type: Number,
      default: 1,
      min: 1,
    },
    latestVersionCode: {
      type: Number,
      default: 11,
      min: 1,
    },
    // iOS-specific build number comparison
    minimumSupportedBuildNumber: {
      type: Number,
      default: 1,
      min: 0,
    },
    latestBuildNumber: {
      type: Number,
      default: 11,
      min: 1,
    },
    // Semver versioning supported for both Android and iOS
    minimumRequiredVersion: {
      type: String,
      default: '1.0.0',
      trim: true,
    },
    minimumSupportedVersion: {
      type: String,
      default: '1.0.0',
      trim: true,
    },
    latestVersion: {
      type: String,
      required: true,
      default: '1.0.2',
      trim: true,
    },
    // Policy enforcement controls
    enforceUpdate: {
      type: Boolean,
      default: false,
    },
    forceUpdate: {
      type: Boolean,
      default: false,
    },
    updateMessage: {
      type: String,
      default: 'A new version of MedEase is available. Please update to continue learning without interruption.',
      trim: true,
    },
    message: {
      type: String,
      trim: true,
    },
    storeUrl: {
      type: String,
      required: true,
      trim: true,
    },
    updatedBy: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
  }
);

// Compares semantic versions (e.g. "1.10.0" vs "1.9.0")
function compareSemverStrings(v1, v2) {
  if (typeof v1 !== 'string' || typeof v2 !== 'string') return 0;
  const parse = (v) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((p) => {
        const n = parseInt(p, 10);
        return Number.isFinite(n) ? n : 0;
      });
  const p1 = parse(v1);
  const p2 = parse(v2);
  const maxLen = Math.max(p1.length, p2.length, 3);
  for (let i = 0; i < maxLen; i++) {
    const num1 = p1[i] ?? 0;
    const num2 = p2[i] ?? 0;
    if (num1 < num2) return -1;
    if (num1 > num2) return 1;
  }
  return 0;
}

// Keep aliases in sync and validate that minimum required version <= latest version
appVersionPolicySchema.pre('save', function (next) {
  // Synchronize enforceUpdate and forceUpdate
  if (this.enforceUpdate !== undefined && this.forceUpdate === undefined) {
    this.forceUpdate = this.enforceUpdate;
  } else if (this.forceUpdate !== undefined && this.enforceUpdate === undefined) {
    this.enforceUpdate = this.forceUpdate;
  } else if (this.enforceUpdate !== undefined) {
    this.forceUpdate = this.enforceUpdate;
  }

  // Synchronize minimumRequiredVersion and minimumSupportedVersion
  const minVer = this.minimumRequiredVersion || this.minimumSupportedVersion || '1.0.0';
  this.minimumRequiredVersion = minVer;
  this.minimumSupportedVersion = minVer;

  // Synchronize updateMessage and message
  const msg = this.updateMessage || this.message || 'A new version of MedEase is available. Please update to continue learning.';
  this.updateMessage = msg;
  this.message = msg;

  // Semver validation: minimum version must not exceed latest version
  if (this.latestVersion && minVer) {
    if (compareSemverStrings(minVer, this.latestVersion) > 0) {
      return next(
        new Error(
          `Validation failed: minimumRequiredVersion (${minVer}) cannot exceed latestVersion (${this.latestVersion})`
        )
      );
    }
  }

  // Android build code validation if configured
  if (this.platform === 'android') {
    if (this.minimumSupportedVersionCode && this.latestVersionCode) {
      if (this.minimumSupportedVersionCode > this.latestVersionCode) {
        return next(
          new Error(
            `Validation failed: minimumSupportedVersionCode (${this.minimumSupportedVersionCode}) cannot exceed latestVersionCode (${this.latestVersionCode})`
          )
        );
      }
    }
  }

  // iOS build number validation if configured
  if (this.platform === 'ios') {
    if (this.minimumSupportedBuildNumber && this.latestBuildNumber) {
      if (this.minimumSupportedBuildNumber > this.latestBuildNumber) {
        return next(
          new Error(
            `Validation failed: minimumSupportedBuildNumber (${this.minimumSupportedBuildNumber}) cannot exceed latestBuildNumber (${this.latestBuildNumber})`
          )
        );
      }
    }
  }

  next();
});

export const AppVersionPolicy = mongoose.model('AppVersionPolicy', appVersionPolicySchema);
export default AppVersionPolicy;
