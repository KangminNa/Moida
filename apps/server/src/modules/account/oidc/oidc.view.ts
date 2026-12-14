/** OIDC 안내 문서 (/oidc/.well-known/openid-configuration). issuer는 <사이트>/oidc */
export class OidcDiscoveryView {
  constructor(private readonly issuer: string) {}

  toJSON() {
    const at = this.issuer;
    return {
      issuer: at,
      authorization_endpoint: `${at}/authorize`,
      token_endpoint: `${at}/token`,
      userinfo_endpoint: `${at}/userinfo`,
      jwks_uri: `${at}/jwks`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['openid', 'email', 'profile'],
      claims_supported: ['sub', 'email', 'email_verified', 'name'],
    };
  }
}

/** 공개 키 목록 (/oidc/jwks) */
export class OidcJwksView {
  /** 공개 키(JWK)들: kty · kid · use · alg · n · e */
  constructor(private readonly keys: readonly object[]) {}

  toJSON() {
    return { keys: this.keys };
  }
}

/** 코드 → 토큰 (/oidc/token). 접근 토큰도 서명한 것이라 표에 남지 않는다 */
export class OidcTokenView {
  constructor(
    private readonly accessToken: string,
    private readonly idToken: string,
    private readonly seconds: number,
  ) {}

  toJSON() {
    return {
      access_token: this.accessToken,
      id_token: this.idToken,
      token_type: 'Bearer',
      expires_in: this.seconds,
      scope: 'openid email profile',
    };
  }
}

/** 로그인한 사람 (/oidc/userinfo, ID 토큰의 내용과 같다) */
export class OidcUserView {
  constructor(
    readonly sub: string,
    readonly email: string,
    readonly name: string,
  ) {}

  toJSON() {
    return { sub: this.sub, email: this.email, email_verified: true, name: this.name };
  }
}

/** Penpot 로그인 점검 (/api/oidc-status): 서명 키 수와 관리자 메일(로그인 아이디가 메일 형식인지) */
export class OidcStatusView {
  constructor(
    private readonly signingKeys: number,
    private readonly ownerEmail: boolean,
  ) {}

  toJSON() {
    return { signingKeys: this.signingKeys, ownerEmail: this.ownerEmail };
  }
}
