import { unstable_cache } from 'next/cache';
import { connection } from 'next/server';
import { graphql } from '@octokit/graphql';

const token = process.env.DISCUSSION_TOKEN;
const repo = process.env.DISCUSSION_REPOSITORY;

const getAnnouncements = unstable_cache(
  async () => {
    const discussions = await graphql<{
      search: {
        nodes: { __typename: string; url: string; title: string; id: string }[];
      };
    }>(
      `
        query ($searchQuery: String!) {
          search(type: DISCUSSION, query: $searchQuery, first: 5) {
            nodes {
              __typename
              ... on Discussion {
                url
                title
                id
              }
            }
          }
        }
      `,
      {
        searchQuery: `repo:${repo} is:open label:pinned category:announcements`,
        headers: { authorization: `token ${token}` }
      }
    ).catch((e: unknown) => {
      // 元のエラーにはリクエストの内容も含まれるので、メッセージだけを残す
      throw new Error(e instanceof Error ? e.message : 'Unknown error');
    });

    return discussions.search.nodes;
  },
  ['announcements'],
  { revalidate: 60 * 10 }
);

export async function GET() {
  // トークンはビルド時には無いので、必ずリクエスト時に処理する
  await connection();

  if (!repo || !token) {
    return Response.json(
      { error: 'DISCUSSION_REPOSITORY and DISCUSSION_TOKEN must be set' },
      { status: 400 }
    );
  }

  try {
    return Response.json(await getAnnouncements());
  } catch (error) {
    console.error(error);
    return Response.json(
      { error: 'Failed to fetch discussions' },
      { status: 500 }
    );
  }
}
