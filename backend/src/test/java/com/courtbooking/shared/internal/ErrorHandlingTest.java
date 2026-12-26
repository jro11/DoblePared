package com.courtbooking.shared.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.notNullValue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.courtbooking.api.model.BookingStatus;
import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.booking.internal.BookingEntity;
import com.courtbooking.shared.ApiException;
import com.courtbooking.shared.SlotRef;
import com.courtbooking.testing.IntegrationTest;
import jakarta.persistence.EntityManager;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.postgresql.util.PSQLException;
import org.postgresql.util.ServerErrorMessage;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@ExtendWith(OutputCaptureExtension.class)
@Import({ErrorHandlingTest.Probe.class, ErrorHandlingTest.Calculator.class})
class ErrorHandlingTest extends IntegrationTest {

    private static final String PROBE = "/api/v1/dev/probe";
    private static final Instant SIX_PM = Instant.parse("2027-01-10T21:00:00Z");

    @Autowired
    private MockMvc mvc;

    /** A service that validates its own arguments. */
    @Validated
    static class Calculator {

        int half(@Min(2) int value) {
            return value / 2;
        }
    }

    /** Endpoints that fail in each of the ways the handler has to deal with. */
    @RestController
    static class Probe {

        record Body(@NotBlank String name, @Size(min = 3) String nickname) {
        }

        private final JdbcClient jdbc;
        private final EntityManager entityManager;
        private final TransactionTemplate transaction;
        private final Calculator calculator;

        Probe(JdbcClient jdbc, EntityManager entityManager, TransactionTemplate transaction, Calculator calculator) {
            this.calculator = calculator;
            this.jdbc = jdbc;
            this.entityManager = entityManager;
            this.transaction = transaction;
        }

        @GetMapping("/dev/probe/api-error")
        void apiError() {
            throw new ApiException(ErrorCode.LAST_OWNER);
        }

        @GetMapping("/dev/probe/conflicts")
        void conflicts() {
            throw new ApiException(ErrorCode.SERIES_CONFLICT, List.of(new SlotRef(
                    new UUID(0, 1), SIX_PM, SIX_PM.plusSeconds(5400))));
        }

        @PostMapping("/dev/probe/body")
        void body(@Valid @RequestBody Body body) {
        }

        @GetMapping("/dev/probe/header")
        void header(@RequestHeader("Idempotency-Key") UUID key) {
        }

        @GetMapping("/dev/probe/invalid-call")
        void invalidCall() {
            calculator.half(1);
        }

        @GetMapping("/dev/probe/unexpected")
        void unexpected() {
            throw new IllegalStateException("a detail that must stay inside");
        }

        /** Moves one booking on top of another with plain SQL. */
        @PostMapping("/dev/probe/overlap-sql")
        void overlapWithSql(@RequestParam UUID id) {
            jdbc.sql("UPDATE booking SET starts_at = :start, ends_at = :end WHERE id = :id")
                    .param("start", SIX_PM.atOffset(ZoneOffset.UTC))
                    .param("end", SIX_PM.plusSeconds(5400).atOffset(ZoneOffset.UTC))
                    .param("id", id)
                    .update();
        }

        /** The same through an entity: the database rejects it when the transaction commits. */
        @PostMapping("/dev/probe/overlap-jpa")
        void overlapWithJpa(@RequestParam UUID id) {
            transaction.executeWithoutResult(status -> {
                BookingEntity booking = entityManager.find(BookingEntity.class, id);
                ReflectionTestUtils.setField(booking, "startsAt", SIX_PM);
                ReflectionTestUtils.setField(booking, "endsAt", SIX_PM.plusSeconds(5400));
            });
        }

        @PostMapping("/dev/probe/duplicate-user")
        void duplicateUser() {
            jdbc.sql("""
                            INSERT INTO app_user (id, email, password_hash, full_name)
                            VALUES (gen_random_uuid(), :email, 'x', 'x')
                            """)
                    .param("email", "private.person@example.com")
                    .update();
        }

        /** PostgreSQL in Spanish writes guillemets around the constraint name in the message. */
        @GetMapping("/dev/probe/overlap-spanish")
        void overlapInSpanish() {
            ServerErrorMessage serverError = new ServerErrorMessage(
                    "SERROR\0C23P01\0Mla fila en conflicto viola la restricción de exclusión «booking_no_overlap»\0"
                            + "nbooking_no_overlap\0");
            throw new DataIntegrityViolationException("overlap", new PSQLException(serverError));
        }

        /** Another exclusion constraint must stay INTERNAL_ERROR even if the text mentions booking_no_overlap. */
        @GetMapping("/dev/probe/other-exclusion")
        void otherExclusion() {
            ServerErrorMessage serverError = new ServerErrorMessage(
                    "SERROR\0C23P01\0Mconflicting key value violates exclusion constraint \"other_constraint\" "
                            + "(not \"booking_no_overlap\")\0nother_constraint\0");
            throw new DataIntegrityViolationException("other", new PSQLException(serverError));
        }
    }

    @Test
    void apiExceptionBecomesProblemJsonWithItsCodeAndTheRequestId() throws Exception {
        var response = problem(mvc.perform(get(PROBE + "/api-error")), 409, "LAST_OWNER")
                .andExpect(jsonPath("$.type").value("about:blank"))
                .andExpect(jsonPath("$.title").value("Conflict"))
                .andExpect(jsonPath("$.status").value(409))
                .andExpect(jsonPath("$.detail").doesNotExist())
                .andExpect(jsonPath("$.errors").doesNotExist())
                .andExpect(jsonPath("$.conflicts").doesNotExist())
                .andReturn().getResponse();

        assertThat(response.getHeader("X-Request-Id")).isNotBlank();
        assertThat(response.getContentAsString()).contains(response.getHeader("X-Request-Id"));
    }

    @Test
    void conflictingSlotsAreListed() throws Exception {
        problem(mvc.perform(get(PROBE + "/conflicts")), 409, "SERIES_CONFLICT")
                .andExpect(jsonPath("$.conflicts[0].courtId").value("00000000-0000-0000-0000-000000000001"))
                .andExpect(jsonPath("$.conflicts[0].startsAt").value("2027-01-10T21:00:00Z"))
                .andExpect(jsonPath("$.conflicts[0].endsAt").value("2027-01-10T22:30:00Z"));
    }

    @Test
    void invalidBodyListsEveryWrongField() throws Exception {
        problem(mvc.perform(post(PROBE + "/body").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\" \",\"nickname\":\"a\"}")), 400, "VALIDATION_FAILED")
                .andExpect(jsonPath("$.errors[*].field").value(contains("name", "nickname")))
                .andExpect(jsonPath("$.errors[*].code").value(contains("NotBlank", "Size")))
                .andExpect(jsonPath("$.detail").doesNotExist());
    }

    @Test
    void unreadableBodyIsAValidationError() throws Exception {
        problem(mvc.perform(post(PROBE + "/body").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content("{not json")), 400, "VALIDATION_FAILED")
                .andExpect(jsonPath("$.detail").doesNotExist());
    }

    @Test
    void invalidParameterOfAGeneratedInterfaceIsAValidationError() throws Exception {
        problem(mvc.perform(get("/api/v1/clubs").param("city", "a".repeat(101))), 400, "VALIDATION_FAILED")
                .andExpect(jsonPath("$.errors[0].field").value("city"))
                .andExpect(jsonPath("$.errors[0].code").value("Size"));
    }

    @Test
    void aViolationInsideAServiceIsOurFaultNotTheClients() throws Exception {
        problem(mvc.perform(get(PROBE + "/invalid-call")), 500, "INTERNAL_ERROR")
                .andExpect(jsonPath("$.errors").doesNotExist());
    }

    @Test
    void unknownEnumValueIsAValidationError() throws Exception {
        problem(mvc.perform(get("/api/v1/clubs").param("sport", "CHESS")), 400, "VALIDATION_FAILED")
                .andExpect(jsonPath("$.errors[0].field").value("sport"))
                .andExpect(jsonPath("$.errors[0].code").value("TypeMismatch"));
    }

    @Test
    void missingHeaderNamesTheHeader() throws Exception {
        problem(mvc.perform(get(PROBE + "/header")), 400, "VALIDATION_FAILED")
                .andExpect(jsonPath("$.errors[0].field").value("Idempotency-Key"));
    }

    @Test
    void unknownRouteIsNotFound() throws Exception {
        problem(mvc.perform(get("/api/v1/clubs/club-a/nothing")), 404, "NOT_FOUND")
                .andExpect(jsonPath("$.detail").doesNotExist());
    }

    @Test
    void wrongMethodKeepsItsStatusAndHeaders() throws Exception {
        problem(mvc.perform(delete("/api/v1/clubs").with(csrf())), 405, "VALIDATION_FAILED")
                .andExpect(header().string("Allow", "GET"));
    }

    @Test
    void wrongContentTypeIsUnsupported() throws Exception {
        problem(mvc.perform(post(PROBE + "/body").with(csrf()).contentType(MediaType.TEXT_PLAIN).content("x")),
                415, "VALIDATION_FAILED");
    }

    @Test
    void errorsAreProblemJsonEvenWhenTheClientAsksForSomethingElse() throws Exception {
        problem(mvc.perform(get(PROBE + "/api-error").accept(MediaType.TEXT_HTML)), 409, "LAST_OWNER");
    }

    @Test
    void unexpectedExceptionSaysNothingAndIsLoggedWithTheRequestId(CapturedOutput output) throws Exception {
        String requestId = problem(mvc.perform(get(PROBE + "/unexpected")), 500, "INTERNAL_ERROR")
                .andExpect(content().string(not(containsString("must stay inside"))))
                .andReturn().getResponse().getHeader("X-Request-Id");

        assertThat(output).contains("[" + requestId + "]").contains("a detail that must stay inside");
    }

    @ParameterizedTest
    @ValueSource(strings = {"/overlap-sql", "/overlap-jpa"})
    void overlappingBookingBecomesSlotTaken(String path) throws Exception {
        UUID club = data.club().insert();
        UUID court = data.court(club).insert();
        data.booking(club, court).between(SIX_PM, SIX_PM.plusSeconds(5400)).insert();
        UUID later = data.booking(club, court).status(BookingStatus.CONFIRMED)
                .between(SIX_PM.plusSeconds(86_400), SIX_PM.plusSeconds(91_800))
                .insert();

        problem(mvc.perform(post(PROBE + path).with(csrf()).param("id", later.toString())), 409, "SLOT_TAKEN");
    }

    @Test
    void spanishPostgreSqlOverlapBecomesSlotTaken() throws Exception {
        problem(mvc.perform(get(PROBE + "/overlap-spanish")), 409, "SLOT_TAKEN");
    }

    @Test
    void anotherExclusionConstraintIsNotTakenForSlotTaken() throws Exception {
        problem(mvc.perform(get(PROBE + "/other-exclusion")), 500, "INTERNAL_ERROR");
    }

    @Test
    void otherDatabaseErrorsAreInternalAndTheirValuesStayOutOfTheLog(CapturedOutput output) throws Exception {
        data.user("private.person@example.com");

        problem(mvc.perform(post(PROBE + "/duplicate-user").with(csrf())), 500, "INTERNAL_ERROR");

        assertThat(output).contains("app_user_email_key").doesNotContain("private.person@example.com");
    }

    private static ResultActions problem(ResultActions result, int expectedStatus, String code) throws Exception {
        return result
                .andExpect(status().is(expectedStatus))
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value(code))
                .andExpect(jsonPath("$.requestId").value(notNullValue()));
    }
}
