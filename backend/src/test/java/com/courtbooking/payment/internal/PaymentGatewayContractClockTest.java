package com.courtbooking.payment.internal;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static org.assertj.core.api.Assertions.assertThat;

import com.courtbooking.payment.internal.fake.FakeGateway;
import com.courtbooking.testing.MutableClock;
import com.tngtech.archunit.base.DescribedPredicate;
import com.tngtech.archunit.core.domain.AccessTarget.CodeUnitAccessTarget;
import com.tngtech.archunit.core.domain.JavaAccess;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;

/** Ensures {@link PaymentGatewayContractTest} uses the test clock and never {@link Instant#now()}. */
class PaymentGatewayContractClockTest {

    @Test
    void doesNotReadTheSystemClock() {
        noClasses().should().accessTargetWhere(new DescribedPredicate<JavaAccess<?>>("reads the system clock") {
            @Override
            public boolean test(JavaAccess<?> access) {
                if (!(access.getTarget() instanceof CodeUnitAccessTarget target)) {
                    return false;
                }
                return target.getOwner().getName().startsWith("java.time.")
                        && target.getName().equals("now")
                        && target.getRawParameterTypes().stream().noneMatch(type -> type.isEquivalentTo(Clock.class));
            }
        }).check(new ClassFileImporter().importClasses(PaymentGatewayContractTest.class));
    }

    @Test
    void findOrderReceivesTheTestClockInstant() {
        List<Instant> seen = new ArrayList<>();
        FakeGateway fake = new FakeGateway();
        PaymentGateway recording = new PaymentGateway() {
            @Override
            public CheckoutSession createCheckout(CheckoutRequest request) {
                return fake.createCheckout(request);
            }

            @Override
            public ProviderOrder getOrder(ClubId club, String providerOrderId) {
                return fake.getOrder(club, providerOrderId);
            }

            @Override
            public Optional<ProviderOrder> findOrder(ClubId club, String externalReference, Instant createdAt) {
                seen.add(createdAt);
                return fake.findOrder(club, externalReference, createdAt);
            }

            @Override
            public ProviderRefund refund(RefundRequest request) {
                return fake.refund(request);
            }
        };

        PaymentGatewayContractTest contract = new PaymentGatewayContractTest() {
            @Override
            protected PaymentGateway gateway() {
                return recording;
            }

            @Override
            protected void payerPays(String providerOrderId) {
                fake.resolve(providerOrderId, true);
            }

            @Override
            protected void payerIsRejected(String providerOrderId) {
                fake.resolve(providerOrderId, false);
            }
        };

        contract.findsAnOrderByOurReference();
        fake.failNext(FakeGateway.Operation.CREATE, 0);
        // Trigger the fallback path of creatingTwiceForOnePaymentNeverMakesASecondOrder.
        contract.creatingTwiceForOnePaymentNeverMakesASecondOrder();
        // Force the second createCheckout call to throw so the catch-block findOrder also runs.
        PaymentGatewayContractTest failingDuplicate = new PaymentGatewayContractTest() {
            private int creates;

            @Override
            protected PaymentGateway gateway() {
                return new PaymentGateway() {
                    @Override
                    public CheckoutSession createCheckout(CheckoutRequest request) {
                        if (++creates == 2) {
                            throw new PaymentGatewayException("idempotency_key_already_used");
                        }
                        return recording.createCheckout(request);
                    }

                    @Override
                    public ProviderOrder getOrder(ClubId club, String providerOrderId) {
                        return recording.getOrder(club, providerOrderId);
                    }

                    @Override
                    public Optional<ProviderOrder> findOrder(ClubId club, String externalReference, Instant createdAt) {
                        return recording.findOrder(club, externalReference, createdAt);
                    }

                    @Override
                    public ProviderRefund refund(RefundRequest request) {
                        return recording.refund(request);
                    }
                };
            }

            @Override
            protected void payerPays(String providerOrderId) {
                fake.resolve(providerOrderId, true);
            }

            @Override
            protected void payerIsRejected(String providerOrderId) {
                fake.resolve(providerOrderId, false);
            }
        };
        failingDuplicate.creatingTwiceForOnePaymentNeverMakesASecondOrder();

        assertThat(seen).hasSize(3).containsOnly(MutableClock.START);
    }
}
