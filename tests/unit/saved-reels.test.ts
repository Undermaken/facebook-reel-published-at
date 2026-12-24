import { afterEach, expect, it, vi } from 'vitest';
import { extractRecords } from '../../src/data';
import { authorUrl, readSaved, saveReel } from '../../src/saved-reels';
import { story } from '../fixtures/stories';

afterEach(() => vi.unstubAllGlobals());

it('merges metrics only for matching videos and keeps likes distinct from reactions', () => {
  const item = story('123');
  Object.assign(item.attachments[0]!.media, {
    playable_duration_in_ms: 17589,
    loop_count: 42,
  });
  expect(
    extractRecords([
      {
        ...item,
        fb_reel_react_button: {
          story: { feedback: { unified_reactors: { count: 300 } } },
        },
      },
      { __typename: 'Video', id: '123', video_view_count: 0, like_count: 120 },
      {
        video_id: '456',
        feedback: { unified_reactors: { count: 15 } },
        view_count: -1,
        like_count: '12K',
      },
      { feedback: { likers: { count: 600 } }, video_view_count: 42 },
    ]),
  ).toEqual([
    {
      videoId: '123',
      publishTime: 1792070163,
      duration: 17.589,
      likes: 120,
      reactions: 300,
      views: 0,
    },
    { videoId: '456', reactions: 15 },
  ]);
});

it('strips tracking parameters and ignores unsafe URLs and remote thumbnails', () => {
  expect(authorUrl('/profile.php?id=123&ref=ignored')).toBe(
    'https://www.facebook.com/profile.php?id=123',
  );
  expect(authorUrl('/creator.name/?fbclid=abc')).toBe(
    'https://www.facebook.com/creator.name/',
  );
  for (const url of [
    'https://evil.test',
    'javascript:alert(1)',
    '/l.php?u=foo&h=123',
    '//evil.test/path',
  ]) {
    expect(authorUrl(url)).toBeUndefined();
  }
  const item = {
    videoId: '123',
    url: 'https://www.facebook.com/reel/123/',
    savedAt: 1,
    author: 'Creator',
  };
  expect(readSaved('savedReel:456', item)).toBeUndefined();
  expect(
    readSaved('savedReel:123', { ...item, url: 'https://evil.test' }),
  ).toBeUndefined();
  expect(
    readSaved('savedReel:123', { ...item, thumbnail: 'https://evil.test/image.jpg' }),
  ).toBeUndefined();
});

it('keeps the original snapshot when already saved and propagates storage failures', async () => {
  const item = {
    videoId: '123',
    url: 'https://www.facebook.com/reel/123/',
    savedAt: 1,
    author: 'Creator',
  };
  const get = vi
    .fn()
    .mockResolvedValueOnce({ 'savedReel:123': item })
    .mockResolvedValue({});
  const set = vi.fn().mockRejectedValue(new Error('quota'));
  vi.stubGlobal('chrome', { storage: { local: { get, set } } });
  expect(await saveReel({ ...item, savedAt: 2 })).toBe(false);
  expect(set).not.toHaveBeenCalled();
  await expect(saveReel(item)).rejects.toThrow('quota');
});

it('matches only valid comment totals to their own Reel, including zero and deferred fragments', () => {
  expect(
    extractRecords([
      {
        video_id: '21',
        feedback: { comment_count: 3 },
        fb_reel_react_button: { story: { feedback: { total_comment_count: 4971 } } },
      },
      {
        video_id: '22',
        fb_reel_comment_button: { story: { feedback: { total_comment_count: 0 } } },
      },
      { video_id: '23', feedback: { total_comment_count: -1 } },
      { video_id: '24', feedback: { total_comment_count: '1.2K' } },
      { feedback: { total_comment_count: 42 } },
      { video_id: '25', feedback: { comment_count: 14 } },
      { video_id: '25', length_in_second: 17 },
    ]),
  ).toEqual([
    { videoId: '21', comments: 4971 },
    { videoId: '22', comments: 0 },
    { videoId: '25', comments: 14, duration: 17 },
  ]);
});
