// post.ts — Post service (Contracts migration M-03)
//
// Pagination: filtered queries (category/topic/keyword) use cursor
// exclusively; plain NORMAL lists also accept lastId for backward compat.

import { readQaSummary, qaAnswerLabel } from '../utils/mentor-qa';
import { resolvePostType, assertStrongEtag, validateTopicIds } from '../utils/post-policy';
import type { PostEdit } from '../types/post-contract';
import { community } from './post-community';
import { api } from './api';
import type { PostCardItem, PostDetail, ServiceCursorPage } from '../types/business';
import type {
  PostCreateRequest,
  PostDetailVO,
  PostListBO,
  PostPageQuery,
} from '../types/post-contract';
import { formatTime, TimeStyle } from '../utils/time-util';
import { getAvatarInfo } from '../utils/avatar';
import { resolveContentTitle } from '../utils/content-presentation';

export const mapPostListItem = (post: PostListBO): PostCardItem => ({
  postType: resolvePostType(post.postType),
  title: post.title,
  displayTitle: resolveContentTitle(post.title, post.content),
  category: post.category,
  topics: post.topics ?? [],
  qaSummary: readQaSummary(post.qaSummary),
  qaStateLabel: qaAnswerLabel(post.qaSummary),
  commentPermission: post.commentPermission,
  id: post.id,
  userId: post.author.id,
  content: post.content || '',
  images: post.attachments.map((item) => item.url).filter(Boolean),
  createdAt: formatTime(post.publishedAt ?? '', TimeStyle.POST),
  nickname: post.author.nickname ?? '',
  avatarUrl: post.author.avatarUrl ?? '',
  commentCount: post.commentCount || 0,
  likeCount: post.likeCount || 0,
  viewCount: post.viewCount || 0,
  isLiked: post.liked,
});

const mapPostDetail = (post: PostDetailVO): PostDetail => ({
  postType: resolvePostType(post.postType),
  title: post.title,
  displayTitle: resolveContentTitle(post.title, post.content),
  category: post.category,
  topics: post.topics ?? [],
  qaSummary: readQaSummary(post.qaSummary),
  qaStateLabel: qaAnswerLabel(post.qaSummary),
  commentPermission: post.commentPermission,
  id: post.id,
  userId: post.author.id,
  nickname: post.author.nickname ?? '',
  avatar: post.author.avatarUrl ?? '',
  content: post.content || '',
  images: post.attachments.map((item) => item.url).filter(Boolean),
  commentCount: post.commentCount || 0,
  likeCount: post.likeCount || 0,
  isLiked: post.liked,
  createdAtText: post.publishedAt ? formatTime(post.publishedAt, TimeStyle.POST) : '',
  viewCount: post.viewCount || 0,
  isSelf: false,
  _avatarBg: getAvatarInfo(post.author.nickname ?? '').bg,
  _avatarChar: getAvatarInfo(post.author.nickname ?? '').char,
});

/** Query posts. Filtered queries (category/topic/keyword) use cursor
 *  exclusively; plain NORMAL lists also accept lastId for backward compat. */
export const fetchPostList = async (
  query: PostPageQuery,
): Promise<ServiceCursorPage<PostCardItem>> => {
  const type = query.postType ?? 'NORMAL';
  const filtered = type !== 'NORMAL' || !!query.categoryId || !!query.topicId;
  // Strip lastId when filtered — the new contract requires cursor for filtered queries
  const wireQuery = filtered && query.lastId && !query.cursor
    ? { ...query, lastId: undefined }
    : query;
  const page = await api.post.getList({ ...wireQuery, postType: type });
  return {
    list: page.list
      .filter((item) => type === 'ALL' || resolvePostType(item.postType) === type)
      .map(mapPostListItem),
    hasMore: page.hasMore,
    cursor: page.cursor,
    nextCursor: page.cursor ?? page.nextCursor ?? undefined,
  };
};

export const getUserPosts = async (
  userId: string,
  options: { lastId?: string; cursor?: string; pageSize?: number; status?: number } = {},
): Promise<ServiceCursorPage<PostCardItem>> => {
  const { cursor, pageSize = 20, status } = options;

  const page = await api.post.getList({
    pageSize,
    status,
    userId,
    cursor,
    postType: 'NORMAL',
  });
  return {
    list: page.list
      .filter((item) => resolvePostType(item.postType) === 'NORMAL')
      .map(mapPostListItem),
    hasMore: page.hasMore,
    cursor: page.cursor,
    nextCursor: page.cursor ?? page.nextCursor ?? undefined,
  };
};

export const getUserLikedPosts = async (
  userId: string,
  options: { lastId?: string; pageSize?: number } = {},
): Promise<ServiceCursorPage<PostCardItem>> => {
  const { lastId, pageSize = 20 } = options;

  const page = await api.post.getUserLikePost(userId, lastId, pageSize);
  return {
    list: page.list
      .filter((item) => resolvePostType(item.postType) === 'NORMAL')
      .map(mapPostListItem),
    hasMore: page.hasMore,
    nextCursor: page.nextCursor ?? undefined,
  };
};

export const getPostDetail = async (postId: string): Promise<PostDetail> => {
  if (!postId) {
    return Promise.reject(new Error('postId不能为空'));
  }

  const detail = await api.post.getDetail(postId);
  return mapPostDetail(detail);
};

export const publishPost = async (data: PostCreateRequest): Promise<PostCardItem> => {
  const { content, title, attachmentItems, postType, categoryId, topicIds } = data;
  if (
    (postType === 'MENTOR_QA' || categoryId || topicIds?.length) &&
    false
  )
    throw new Error('分类话题服务尚未开放');
  if (postType === 'MENTOR_QA' && ((!categoryId)))
    throw new Error('答疑尚未开放或未选择分类');
  validateTopicIds(topicIds ?? []);

  if (!content || content.trim().length === 0) {
    return Promise.reject(new Error('帖子内容不能为空'));
  }

  const card = await api.post.create({
    title,
    content: content.trim(),
    attachmentItems,
    postType,
    categoryId,
    topicIds,
  });

  return mapPostListItem(card);
};

export const getEditablePost = async (postId: string) => {
  const response = await api.post.getEditable(postId);
  assertStrongEtag(response.headers.etag);
  if (response.data.id !== postId || !['NORMAL', 'MENTOR_QA'].includes(response.data.postType))
    throw new Error('编辑表示类型或目标不受支持');
  return { post: response.data, etag: response.headers.etag };
};

export const editPost = async (postId: string, data: PostEdit, etag: string) => {
  validateTopicIds(data.topicIds ?? []);
  const response = await api.post.edit(postId, data, assertStrongEtag(etag));
  assertStrongEtag(response.headers.etag);
  if (response.data.id !== postId || !['NORMAL', 'MENTOR_QA'].includes(response.data.postType))
    throw new Error('编辑响应不符合契约，请保留草稿并重新读取');
  return response;
};

export const deletePost = async (postId: string): Promise<void> => {
  if (!postId) {
    return Promise.reject(new Error('postId不能为空'));
  }

  await api.post.remove(postId);
};

export const togglePostCollect = (postId: string, collect: boolean): Promise<unknown> => {
  if (!postId) {
    return Promise.reject(new Error('postId不能为空'));
  }

  return community.setFavorite(postId, collect);
};