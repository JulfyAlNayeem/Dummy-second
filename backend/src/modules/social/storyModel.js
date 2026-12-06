import mongoose from 'mongoose';
const { Schema } = mongoose;

const storySchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    mediaUrl: { type: String, required: true, trim: true },
    mediaType: { type: String, enum: ['image', 'video'], default: 'image' },
    caption: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { timestamps: true }
);

storySchema.index({ user: 1, createdAt: -1 });

export default mongoose.models.Story || mongoose.model('Story', storySchema);
