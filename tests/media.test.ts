import { describe, expect, it } from 'vitest';
import { NoMediaError, PermanentError } from '../src/core/errors';
import {
  extractGraphqlTweet,
  guessExtFromUrl,
  isMp4Candidate,
  mapFxTweet,
  mapVxResponse,
  mapXGraphqlTweet,
  selectBestMp4,
  withOrigPhotoParam,
} from '../src/core/media';

const MP4 = (bitrate: number, tag: string, w = 1280, h = 720) => ({
  url: `https://video.twimg.com/ext_tw_video/1/pu/vid/${w}x${h}/${tag}.mp4?tag=12`,
  bitrate,
  content_type: 'video/mp4',
});

describe('selectBestMp4', () => {
  it('picks the highest-bitrate mp4 and ignores HLS', () => {
    const best = selectBestMp4([
      { url: 'https://video.twimg.com/a/playlist.m3u8', bitrate: 99999999, content_type: 'application/x-mpegURL' },
      MP4(256000, 'low'),
      MP4(2176000, 'high'),
      MP4(832000, 'mid'),
      { url: 'https://video.twimg.com/x.m3u8', bitrate: 5000000, container: 'm3u8' },
      null,
      undefined,
    ]);
    expect(best).toEqual({ url: MP4(2176000, 'high').url, bitrate: 2176000 });
  });

  it('recognises mp4 candidates by content type, container or extension', () => {
    expect(isMp4Candidate({ url: 'https://cdn/x', content_type: 'video/mp4' })).toBe(true);
    expect(isMp4Candidate({ url: 'https://cdn/x', container: 'mp4' })).toBe(true);
    expect(isMp4Candidate({ url: 'https://cdn/x.mp4?tag=1' })).toBe(true);
    expect(isMp4Candidate({ url: 'https://cdn/x.mp4' })).toBe(true);
    expect(isMp4Candidate({ url: 'https://cdn/x.m3u8?tag=1', content_type: 'video/mp4' })).toBe(false);
    expect(isMp4Candidate({ url: 'https://cdn/x', content_type: 'application/x-mpegURL' })).toBe(false);
    expect(isMp4Candidate({ url: 'https://cdn/x', container: 'm3u8' })).toBe(false);
    expect(isMp4Candidate({ url: 'https://cdn/x.webm' })).toBe(false);
    expect(isMp4Candidate({ url: '' })).toBe(false);
    expect(isMp4Candidate(null)).toBe(false);
  });

  it('returns null when no mp4 is present and keeps the first on ties', () => {
    expect(selectBestMp4([{ url: 'https://x/y.m3u8', content_type: 'application/x-mpegURL' }])).toBeNull();
    expect(selectBestMp4([])).toBeNull();
    const best = selectBestMp4([MP4(1000, 'first'), MP4(1000, 'second')]);
    expect(best?.url).toContain('/first.mp4');
  });

  it('treats missing bitrate as 0', () => {
    expect(selectBestMp4([{ url: 'https://cdn/a.mp4' }, MP4(100, 'b')])?.url).toContain('/b.mp4');
    expect(selectBestMp4([{ url: 'https://cdn/a.mp4' }])).toEqual({ url: 'https://cdn/a.mp4', bitrate: 0 });
  });
});

describe('photo helpers', () => {
  it('forces name=orig on pbs.twimg.com only', () => {
    expect(withOrigPhotoParam('https://pbs.twimg.com/media/AbC.jpg?name=small')).toBe(
      'https://pbs.twimg.com/media/AbC.jpg?name=orig',
    );
    expect(withOrigPhotoParam('https://pbs.twimg.com/media/AbC.jpg')).toBe(
      'https://pbs.twimg.com/media/AbC.jpg?name=orig',
    );
    expect(withOrigPhotoParam('https://example.com/a.jpg?name=small')).toBe('https://example.com/a.jpg?name=small');
  });

  it('guesses extension from the URL', () => {
    expect(guessExtFromUrl('https://pbs.twimg.com/media/x.jpeg?name=orig', 'jpg')).toBe('jpg');
    expect(guessExtFromUrl('https://pbs.twimg.com/media/x.png', 'jpg')).toBe('png');
    expect(guessExtFromUrl('https://pbs.twimg.com/media/x.weirdlong', 'jpg')).toBe('jpg');
    expect(guessExtFromUrl('not a url', 'jpg')).toBe('jpg');
  });
});

describe('mapFxTweet', () => {
  const fxVideo = {
    code: 200,
    message: 'OK',
    tweet: {
      author: { screen_name: 'NASAArtemis' },
      media: {
        all: [
          {
            type: 'video',
            url: 'https://video.twimg.com/amplify_video/1/vid/avc1/1920x1080/direct.mp4?tag=29',
            thumbnail_url: 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/T.jpg',
            duration: 27.569,
            width: 1920,
            height: 1080,
            format: 'video/mp4',
            variants: [
              { url: 'https://video.twimg.com/amplify_video/1/pl/avc1/1920x1080/playlist.m3u8', bitrate: 0, content_type: 'application/x-mpegURL' },
              MP4(10368000, 'best', 1920, 1080),
              MP4(2176000, 'mid', 1280, 720),
            ],
            formats: [
              { url: 'https://video.twimg.com/amplify_video/1/pl/avc1/playlist.m3u8', container: 'm3u8', bitrate: 0, codec: 'h264' },
              { url: 'https://video.twimg.com/amplify_video/1/vid/avc1/1920x1080/best.mp4?tag=29', container: 'mp4', bitrate: 10368000, codec: 'h264' },
            ],
          },
        ],
      },
    },
  };

  it('maps a video tweet to the highest-bitrate mp4', () => {
    const parsed = mapFxTweet(fxVideo, '2137973761336905920');
    expect(parsed.screenName).toBe('NASAArtemis');
    expect(parsed.skippedGif).toBe(0);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toMatchObject({
      index: 1,
      kind: 'video',
      ext: 'mp4',
      bitrate: 10368000,
      width: 1920,
      height: 1080,
      durationMs: 27569,
    });
    expect(parsed.items[0].url).toContain('/best.mp4');
  });

  it('maps mixed multi-media (photos + video + gif) keeping original order and indices', () => {
    const data = {
      tweet: {
        author: { screen_name: 'mix' },
        media: {
          all: [
            { type: 'photo', url: 'https://pbs.twimg.com/media/A.jpg?name=large', width: 1200, height: 800 },
            {
              type: 'video',
              duration: 5,
              variants: [MP4(800000, 'v-low'), MP4(4000000, 'v-hi')],
            },
            { type: 'gif', url: 'https://video.twimg.com/tweet_video/g.mp4' },
            { type: 'photo', url: 'https://pbs.twimg.com/media/B.png', width: 10, height: 10 },
          ],
        },
      },
    };
    const parsed = mapFxTweet(data, '1111111111111111111');
    expect(parsed.screenName).toBe('mix');
    expect(parsed.skippedGif).toBe(1);
    expect(parsed.items.map((i) => [i.index, i.kind])).toEqual([
      [1, 'photo'],
      [2, 'video'],
      [4, 'photo'],
    ]);
    expect(parsed.items[0].url).toBe('https://pbs.twimg.com/media/A.jpg?name=orig');
    expect(parsed.items[0].ext).toBe('jpg');
    expect(parsed.items[1].url).toContain('/v-hi.mp4');
    expect(parsed.items[1].bitrate).toBe(4000000);
    expect(parsed.items[2].ext).toBe('png');
  });

  it('falls back to media.videos/photos when media.all is absent', () => {
    const data = {
      tweet: {
        media: {
          videos: [{ type: 'video', variants: [MP4(500000, 'x')] }],
          photos: [{ type: 'photo', url: 'https://pbs.twimg.com/media/P.jpg' }],
        },
      },
    };
    const parsed = mapFxTweet(data, '1234567890123456789', 'fallbackUser');
    expect(parsed.screenName).toBe('fallbackUser');
    expect(parsed.items).toHaveLength(2);
    // fallback order: videos then photos, indices 1..n
    expect(parsed.items[0].kind).toBe('video');
    expect(parsed.items[1].kind).toBe('photo');
  });

  it('warns and skips a video with only HLS streams but keeps the photos', () => {
    const data = {
      tweet: {
        author: { screen_name: 'u' },
        media: {
          all: [
            { type: 'video', variants: [{ url: 'https://video.twimg.com/x.m3u8', content_type: 'application/x-mpegURL' }] },
            { type: 'photo', url: 'https://pbs.twimg.com/media/C.jpg' },
          ],
        },
      },
    };
    const parsed = mapFxTweet(data, '1234567890123456789');
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toMatchObject({ index: 2, kind: 'photo' });
    expect(parsed.warnings.join('\n')).toContain('没有可用的 MP4');
  });

  it('throws NoMediaError for gif-only and empty media', () => {
    const gifOnly = { tweet: { media: { all: [{ type: 'gif', url: 'https://x/g.mp4' }] } } };
    expect(() => mapFxTweet(gifOnly, '1234567890123456789')).toThrowError(NoMediaError);
    expect(() => mapFxTweet(gifOnly, '1234567890123456789')).toThrowError(/GIF/);

    const empty = { tweet: { author: { screen_name: 'u' }, media: {} } };
    expect(() => mapFxTweet(empty, '1234567890123456789')).toThrowError(NoMediaError);
    expect(() => mapFxTweet(empty, '1234567890123456789')).toThrowError(/不含可下载/);
  });

  it('throws PermanentError with the source message when the tweet is missing', () => {
    expect(() => mapFxTweet({ code: 404, message: 'Tweet not found' }, '1234567890123456789')).toThrowError(PermanentError);
    expect(() => mapFxTweet({ code: 404, message: 'Tweet not found' }, '1234567890123456789')).toThrowError(
      /Tweet not found/,
    );
    expect(() => mapFxTweet(null, '1234567890123456789')).toThrowError(PermanentError);
  });
});

describe('mapXGraphqlTweet', () => {
  const gql = {
    data: {
      tweetResult: {
        result: {
          __typename: 'Tweet',
          core: { user_results: { result: { core: { screen_name: 'gqluser' } } } },
          legacy: {
            extended_entities: {
              media: [
                {
                  type: 'video',
                  media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/t.jpg',
                  original_info: { width: 1920, height: 1080 },
                  video_info: {
                    duration_millis: 27569,
                    variants: [
                      { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/x/pl.m3u8' },
                      { content_type: 'video/mp4', bitrate: 2176000, url: 'https://video.twimg.com/x/720.mp4' },
                      { content_type: 'video/mp4', bitrate: 10368000, url: 'https://video.twimg.com/x/1080.mp4' },
                      { content_type: 'video/mp4', bitrate: 832000, url: 'https://video.twimg.com/x/480.mp4' },
                    ],
                  },
                },
                {
                  type: 'photo',
                  media_url_https: 'https://pbs.twimg.com/media/P.jpg',
                  original_info: { width: 100, height: 200 },
                },
                { type: 'animated_gif', video_info: { variants: [{ content_type: 'video/mp4', url: 'https://video.twimg.com/g.mp4' }] } },
              ],
            },
          },
        },
      },
    },
  };

  it('maps GraphQL media to highest-bitrate mp4 and original photo', () => {
    const parsed = mapXGraphqlTweet(gql, '2137973761336905920');
    expect(parsed.screenName).toBe('gqluser');
    expect(parsed.items.map((i) => [i.index, i.kind, i.ext])).toEqual([
      [1, 'video', 'mp4'],
      [2, 'photo', 'jpg'],
    ]);
    expect(parsed.items[0].url).toBe('https://video.twimg.com/x/1080.mp4');
    expect(parsed.items[0].bitrate).toBe(10368000);
    expect(parsed.items[0].durationMs).toBe(27569);
    expect(parsed.items[0].thumbnailUrl).toBe('https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/t.jpg');
    expect(parsed.items[1].url).toBe('https://pbs.twimg.com/media/P.jpg?name=orig');
    expect(parsed.items[1].width).toBe(100);
    expect(parsed.items[1].height).toBe(200);
    expect(parsed.skippedGif).toBe(1);
  });

  it('unwraps TweetWithVisibilityResults and tolerates a missing core user', () => {
    const wrapped = {
      data: {
        tweetResult: {
          result: {
            __typename: 'TweetWithVisibilityResults',
            tweet: {
              __typename: 'Tweet',
              legacy: {
                extended_entities: {
                  media: [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/W.png' }],
                },
              },
            },
          },
        },
      },
    };
    const parsed = mapXGraphqlTweet(wrapped, '1234567890123456789', 'fallback');
    expect(parsed.screenName).toBe('fallback');
    expect(parsed.items[0].url).toBe('https://pbs.twimg.com/media/W.png?name=orig');
  });

  it('reports unavailable tweets (deleted/protected) with a clear reason', () => {
    const tombstone = {
      data: {
        tweetResult: {
          result: { __typename: 'TweetTombstone', tombstone: { text: {} } },
        },
      },
    };
    expect(() => mapXGraphqlTweet(tombstone, '1234567890123456789')).toThrowError(NoMediaError);
    expect(() => mapXGraphqlTweet(tombstone, '1234567890123456789')).toThrowError(/可能已删除、受限或需要登录/);
  });

  it('surfaces GraphQL errors', () => {
    expect(() => extractGraphqlTweet({ errors: [{ message: 'Something went wrong' }] })).toThrowError(/Something went wrong/);
    expect(() => extractGraphqlTweet({})).toThrowError(PermanentError);
  });
});

describe('mapVxResponse', () => {
  it('maps media_extended entries', () => {
    const parsed = mapVxResponse(
      {
        user_screen_name: 'vxuser',
        media_extended: [
          { type: 'video', url: 'https://video.twimg.com/a.mp4?tag=1', bitrate: 123, width: 640, height: 360, duration_millis: 1000 },
          { type: 'image', url: 'https://pbs.twimg.com/media/A.jpg?name=small', width: 5, height: 6 },
          { type: 'gif', url: 'https://video.twimg.com/g.mp4' },
        ],
      },
      '1234567890123456789',
    );
    expect(parsed.screenName).toBe('vxuser');
    expect(parsed.items.map((i) => [i.index, i.kind])).toEqual([
      [1, 'video'],
      [2, 'photo'],
    ]);
    expect(parsed.items[1].url).toBe('https://pbs.twimg.com/media/A.jpg?name=orig');
    expect(parsed.skippedGif).toBe(1);
  });

  it('maps mediaURLs when media_extended is missing', () => {
    const parsed = mapVxResponse(
      {
        mediaURLs: [
          'https://video.twimg.com/v.mp4',
          'https://video.twimg.com/pl.m3u8',
          'https://pbs.twimg.com/media/P.png',
        ],
      },
      '1234567890123456789',
      'u',
    );
    expect(parsed.items.map((i) => i.kind)).toEqual(['video', 'photo']);
    expect(parsed.items[0].url).toBe('https://video.twimg.com/v.mp4');
  });

  it('rejects an error payload', () => {
    expect(() => mapVxResponse({ error: 'Tweet not found' }, '1234567890123456789')).toThrowError(/Tweet not found/);
  });
});
