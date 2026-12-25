import { FC, FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Modal,
  ModalOverlay,
  ModalContent,
  ModalHeader,
  ModalFooter,
  ModalBody,
  ModalCloseButton,
  Button,
  FormControl,
  FormErrorMessage,
  FormHelperText,
  Input,
  FormLabel,
  Stack,
  Text,
  Link,
  Spinner
} from '@chakra-ui/react';
import { ExternalLinkIcon } from '@chakra-ui/icons';
import { FormattedMessage, useIntl } from 'react-intl';
import { getDocsUrl } from '~/utils/constants';
import { getLastDomain } from '~/utils/contexts/auth';
import { useLoginServer } from '~/utils/hooks/api/use-login-server';
import { useAuth } from '~/utils/hooks/use-auth';

type Props = {
  isOpen: boolean;
  onClose: () => void;
};

const helpDocs = getDocsUrl('help/mastodon-account-integration');

export const LoginModal: FC<Props> = ({ isOpen, onClose }) => (
  <Modal isOpen={isOpen} onClose={onClose} isCentered>
    <ModalOverlay />
    <ModalContent>
      <ModalHeader>
        <FormattedMessage id="navbar.login.modal.title" />
      </ModalHeader>
      <ModalCloseButton />

      {/* 閉じると、入力や確認の結果も捨てる */}
      <LoginForm onClose={onClose} />
    </ModalContent>
  </Modal>
);

const LoginForm: FC<Pick<Props, 'onClose'>> = ({ onClose }) => {
  const { signIn } = useAuth();
  const intl = useIntl();
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [domain, setDomain] = useState('');
  const { server, errorCode, isChecking, retry } = useLoginServer(domain);

  useEffect(() => {
    setDomain(getLastDomain());
  }, []);

  const handleLogin = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      if (!signIn || !server) {
        return;
      }

      void (async () => {
        setIsSigningIn(true);
        try {
          await signIn(server.type, server.domain);
        } finally {
          onClose();
        }
      })();
    },
    [signIn, server, onClose]
  );

  if (isSigningIn) {
    return (
      <ModalBody paddingBottom={8}>
        <Stack spacing={12} align="center" textAlign="center">
          <Text>
            <FormattedMessage id="navbar.login.modal.continue" />
          </Text>

          <Spinner size="xl" />
        </Stack>
      </ModalBody>
    );
  }

  return (
    <form onSubmit={handleLogin} noValidate>
      <ModalBody>
        <Stack spacing={4}>
          <Text>
            <FormattedMessage id="navbar.login.modal.body" />
          </Text>

          <FormControl isInvalid={!!errorCode}>
            <FormLabel>
              <FormattedMessage id="navbar.login.modal.domain" />
            </FormLabel>

            <Input
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              placeholder={intl.formatMessage({
                id: 'navbar.login.modal.domain.placeholder'
              })}
              value={domain}
              onChange={e => setDomain(e.target.value)}
            />

            {/* 結果が出てもボタンの位置が動かないように、1行分は空けておく */}
            <FormHelperText minHeight="1.25rem" hidden={!!errorCode}>
              {isChecking && <FormattedMessage id="auth.server.checking" />}
              {server && <FormattedMessage id={`auth.server.${server.type}`} />}
            </FormHelperText>
            {errorCode && (
              <FormErrorMessage>
                <FormattedMessage id={`api-error.${errorCode}`} />
              </FormErrorMessage>
            )}
            {errorCode && errorCode !== 'invalid_domain' && (
              <Button variant="link" size="sm" marginTop={2} onClick={retry}>
                <FormattedMessage id="auth.server.retry" />
              </Button>
            )}
          </FormControl>

          <Text fontSize="xs">
            <FormattedMessage id="navbar.login.modal.bot" />
          </Text>

          <Link href={helpDocs} isExternal>
            <Text fontSize="xs">
              <FormattedMessage id="navbar.login.modal.help" />
              <ExternalLinkIcon mx="2px" />
            </Text>
          </Link>
        </Stack>
      </ModalBody>

      <ModalFooter>
        <Button
          type="submit"
          colorScheme="blue"
          width="100%"
          isLoading={isChecking}
          isDisabled={!server}
        >
          <FormattedMessage id="navbar.login" />
        </Button>
      </ModalFooter>
    </form>
  );
};
