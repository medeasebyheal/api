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
    // iOS-specific version comparison
    minimumSupportedVersion: {
      type: String,
      default: '1.0.0',
      trim: true,
    },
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
    // Shared marketing version & policy controls
    latestVersion: {
      type: String,
      required: true,
      default: '1.0.2',
      trim: true,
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

// Prevent accidental misconfiguration where minimum supported > latest available
appVersionPolicySchema.pre('save', function (next) {
  if (this.platform === 'android') {
    if (this.minimumSupportedVersionCode > this.latestVersionCode) {
      return next(
        new Error(
          `Validation failed: minimumSupportedVersionCode (${this.minimumSupportedVersionCode}) cannot exceed latestVersionCode (${this.latestVersionCode})`
        )
      );
    }
  }

  if (this.platform === 'ios') {
    if (this.minimumSupportedBuildNumber > this.latestBuildNumber) {
      return next(
        new Error(
          `Validation failed: minimumSupportedBuildNumber (${this.minimumSupportedBuildNumber}) cannot exceed latestBuildNumber (${this.latestBuildNumber})`
        )
      );
    }
  }

  next();
});

export const AppVersionPolicy = mongoose.model('AppVersionPolicy', appVersionPolicySchema);
export default AppVersionPolicy;
