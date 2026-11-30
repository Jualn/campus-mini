import { http } from '../utils/request';
import type { DictionaryPage, PostCategory, PostTopic, PostType } from '../types/post-contract';

export function getPostCategories(postType: PostType, cursor?: string) {
  {}
  return http.get<DictionaryPage<PostCategory>>('/v1/post-categories', {
    postType,
    status: 'ACTIVE',
    pageSize: 50,
    cursor,
  });
}
export function getPostTopics(cursor?: string) {
  {}
  return http.get<DictionaryPage<PostTopic>>('/v1/topics', {
    status: 'ACTIVE',
    pageSize: 50,
    cursor,
  });
}
