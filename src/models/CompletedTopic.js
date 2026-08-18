import mongoose from 'mongoose';

const completedTopicSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    subject: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true },
    topic: { type: mongoose.Schema.Types.ObjectId, ref: 'Topic', required: true },
  },
  { timestamps: true }
);

completedTopicSchema.index({ user: 1, topic: 1 }, { unique: true });
completedTopicSchema.index({ user: 1, subject: 1 });

export const CompletedTopic = mongoose.models.CompletedTopic || mongoose.model('CompletedTopic', completedTopicSchema);
export default CompletedTopic;
