import express from 'express';
import Post from '../../common/models/postModel.js';
import { Friendship } from '../../common/models/friendshipModel.js';
import { isLogin } from '../../../middlewares/auth.middleware.js';
import { FriendList } from '../../common/models/friendListModel.js';
import User from '../../common/models/userModel.js';
import Story from './storyModel.js';
import { uploadImage as uploadImageMiddleware } from '../../../middlewares/multerConfig.js';
import { uploadImage } from '../../common/controllers/uploads.controller.js';

const router = express.Router();

// Create Post
router.post('/posts', isLogin, async (req, res) => {
  const { content = '', mediaUrls = [] } = req.body;
  try {
    if (typeof content !== 'string' || !Array.isArray(mediaUrls) ||
      mediaUrls.some((media) =>
        !media || typeof media.url !== 'string' || !['image', 'video'].includes(media.type)
      )) {
      return res.status(400).json({ message: 'Invalid post content or media.' });
    }

    if (!content.trim() && mediaUrls.length === 0) {
      return res.status(400).json({ message: 'A post must contain text or an image.' });
    }

    const post = new Post({ user: req.user._id, content: content.trim(), mediaUrls });
    await post.save();
    const populatedPost = await Post.findById(post._id).populate('user', 'name');
    req.io.emit('social:postCreated', populatedPost);
    res.status(201).json(populatedPost);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Edit Post
router.put('/posts/:postId', isLogin, async (req, res) => {
  const { postId } = req.params;
  const { content } = req.body;
  try {
    const post = await Post.findById(postId);
    if (!post) return res.status(404).json({ message: 'Post not found' });
    if (post.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Unauthorized: You can only edit your own posts' });
    }
    post.content = content;
    await post.save();
    const populatedPost = await Post.findById(postId).populate('user', 'name');
    req.io.emit('social:postUpdated', populatedPost);
    res.json(populatedPost);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Delete Post
router.delete('/posts/:postId', isLogin, async (req, res) => {
  const { postId } = req.params;
  try {
    const post = await Post.findById(postId);
    if (!post) return res.status(404).json({ message: 'Post not found' });
    if (post.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Unauthorized: You can only delete your own posts' });
    }
    await Post.deleteOne({ _id: postId });
    req.io.emit('social:postDeleted', postId);
    res.json({ message: 'Post deleted' });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Add Reaction
router.post('/posts/:postId/reaction', isLogin, async (req, res) => {
  const { postId } = req.params;
  const { type } = req.body;
  try {
    if (!['like', 'love', 'haha', 'wow', 'sad', 'angry'].includes(type)) {
      return res.status(400).json({ message: 'Invalid reaction type.' });
    }
    const post = await Post.findById(postId);
    if (!post) return res.status(404).json({ message: 'Post not found' });
    post.reactions[type] = (post.reactions[type] || 0) + 1;
    await post.save();
    const populatedPost = await Post.findById(postId).populate('user', 'name');
    req.io.emit('social:postUpdated', populatedPost);
    res.json(populatedPost);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Add Comment
router.post('/posts/:postId/comments', isLogin, async (req, res) => {
  const { postId } = req.params;
  const { text } = req.body;
  try {
    const post = await Post.findById(postId);
    if (!post) return res.status(404).json({ message: 'Post not found' });
    post.comments.push({ user: req.user._id, text });
    await post.save();
    const populatedPost = await Post.findById(postId)
      .populate('user', 'name')
      .populate('comments.user', 'name')
      .populate('comments.replies.user', 'name');
    req.io.emit('social:postUpdated', populatedPost);
    res.json(populatedPost);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Add Reply
router.post('/posts/:postId/comments/:commentId/replies', isLogin, async (req, res) => {
  const { postId, commentId } = req.params;
  const { text } = req.body;
  try {
    const post = await Post.findById(postId);
    if (!post) return res.status(404).json({ message: 'Post not found' });
    const comment = post.comments.id(commentId);
    if (!comment) return res.status(404).json({ message: 'Comment not found' });
    comment.replies.push({ user: req.user._id, text });
    await post.save();
    const populatedPost = await Post.findById(postId)
      .populate('user', 'name')
      .populate('comments.user', 'name')
      .populate('comments.replies.user', 'name');
    req.io.emit('social:postUpdated', populatedPost);
    res.json(populatedPost);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Get Posts (Filtered by Friends)
router.get('/posts', isLogin, async (req, res) => {
  try {
    // Get pagination parameters from query, with defaults
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 15;
    const skip = (page - 1) * limit;

    // Get user's friend list
    const friendList = await FriendList.findOne({ user: req.user._id }).select('friends');
    const friendIds = friendList ? friendList.friends : [];
    
    // Include user's own posts
    friendIds.push(req.user._id);
    
    // Fetch posts from friends and self with pagination
    const posts = await Post.find({ user: { $in: friendIds } })
      .populate('user', 'name')
      .populate('comments.user', 'name')
      .populate('comments.replies.user', 'name') // Populate user in replies
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);
    
    // Get total count for pagination metadata
    const totalPosts = await Post.countDocuments({ user: { $in: friendIds } });
    
    res.json({
      posts,
      pagination: {
        currentPage: page,
        totalPages: Math.ceil(totalPosts / limit),
        totalPosts,
        limit
      }
    });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.post('/upload', isLogin, uploadImageMiddleware.single('image'), uploadImage);

router.get('/profile/me', isLogin, async (req, res) => {
  try {
    const profile = await User.findById(req.user._id).select('name image bio');
    if (!profile) return res.status(404).json({ message: 'Profile not found.' });
    res.json({ profile });
  } catch (err) {
    console.error('Get social profile error:', err);
    res.status(500).json({ message: 'Failed to fetch profile.' });
  }
});

router.put('/profile/me', isLogin, async (req, res) => {
  try {
    const { image } = req.body;
    if (typeof image !== 'string' || !image.trim()) {
      return res.status(400).json({ message: 'A profile image URL is required.' });
    }

    const profile = await User.findByIdAndUpdate(
      req.user._id,
      { image: image.trim() },
      { new: true, runValidators: true }
    ).select('name image bio');
    if (!profile) return res.status(404).json({ message: 'Profile not found.' });
    res.json({ profile });
  } catch (err) {
    console.error('Update social profile error:', err);
    res.status(500).json({ message: 'Failed to update profile.' });
  }
});

router.post('/stories', isLogin, async (req, res) => {
  try {
    const { mediaUrl, mediaType = 'image', caption = '' } = req.body;
    if (typeof mediaUrl !== 'string' || !mediaUrl.trim()) {
      return res.status(400).json({ message: 'A story image URL is required.' });
    }
    if (!['image', 'video'].includes(mediaType) || typeof caption !== 'string') {
      return res.status(400).json({ message: 'Invalid story media type or caption.' });
    }

    const story = await Story.create({
      user: req.user._id,
      mediaUrl: mediaUrl.trim(),
      mediaType,
      caption,
    });
    await story.populate('user', 'name image');
    res.status(201).json({ story });
  } catch (err) {
    console.error('Create social story error:', err);
    res.status(err.name === 'ValidationError' ? 400 : 500).json({
      message: err.name === 'ValidationError' ? err.message : 'Failed to create story.',
    });
  }
});

router.get('/stories/my', isLogin, async (req, res) => {
  try {
    const stories = await Story.find({ user: req.user._id })
      .populate('user', 'name image')
      .sort({ createdAt: -1 });
    res.json({ stories });
  } catch (err) {
    console.error('Get social stories error:', err);
    res.status(500).json({ message: 'Failed to fetch stories.' });
  }
});

export default router;