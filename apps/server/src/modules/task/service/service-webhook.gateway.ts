import { Injectable } from '@nestjs/common';
import { ExternalFailure } from '../../platform';
import { PublicHttpsGateway } from '../web/public-https.gateway';
import { ServiceSecret } from './service-secret.policy';

/** 보낼 웹훅 하나 (ServiceKeyQuery.webhook이 만든다) */
export interface ServiceWebhookOrder {
  readonly url: string;
  readonly secret: string;
  readonly body: string;
}

// 바깥 요청이 끝났다고 바깥 서비스에 알린다 (docs/바깥연결.md, 2026-12-07). 본문은 GET과 같은 요청 모양이고
// X-Moida-Signature로 서명한다. 2xx가 아니면 실패 (outbox가 다시 보낸다). 내부망은 막는다 (PublicHttpsGateway)
@Injectable()
export class ServiceWebhookGateway extends PublicHttpsGateway {
  protected readonly name = '웹훅';
  protected readonly agent = 'Moida-Webhook/1';
  private static readonly TIMEOUT_MS = 10_000;

  async send(order: ServiceWebhookOrder, now: Date): Promise<void> {
    const target = await this.pin(new URL(order.url));
    const unix = Math.floor(now.getTime() / 1000);
    const headers = {
      'content-type': 'application/json',
      'x-moida-signature': ServiceSecret.signature(order.secret, unix, order.body),
    };
    const signal = AbortSignal.timeout(ServiceWebhookGateway.TIMEOUT_MS);
    const res = await this.open(target, 'POST', headers, order.body, signal).catch(() => {
      throw new ExternalFailure('웹훅 주소에 닿지 못했어요');
    });
    res.resume();
    const status = res.statusCode ?? 0;
    if (status < 200 || status >= 300) throw new ExternalFailure(`웹훅이 ${status}로 답했어요`);
  }
}
