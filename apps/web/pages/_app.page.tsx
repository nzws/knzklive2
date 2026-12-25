import type { AppProps } from 'next/app';
import Head from 'next/head';
import { ChakraProvider } from '@chakra-ui/react';
import { useMemo } from 'react';
import { IntlProvider } from 'react-intl';
import { ProgressProvider } from '@bprogress/next/pages';
import { APIProvider } from '../organisms/providers/api';
import {
  Props as LocaleProps,
  PathProps as LocalePathProps
} from '~/utils/data-fetching/locale';
import { defaultLocale } from '~/locales';
import { generateTheme } from '~/styles/theme';

type InitialPageProps = {
  props?: LocaleProps;
  pathProps?: LocalePathProps;
};

const App = ({ Component, pageProps }: AppProps) => {
  const { props, pathProps } = pageProps as InitialPageProps;
  const theme = useMemo(() => generateTheme(), []);

  return (
    <IntlProvider
      messages={props?.locales}
      locale={pathProps?.locale || defaultLocale}
    >
      <ChakraProvider theme={theme}>
        <APIProvider>
          <ProgressProvider
            options={{ showSpinner: false }}
            color="#fff"
            height="3px"
          >
            <Head>
              <title>KnzkLive</title>
            </Head>

            <Component {...pageProps} />
          </ProgressProvider>
        </APIProvider>
      </ChakraProvider>
    </IntlProvider>
  );
};

export default App;
