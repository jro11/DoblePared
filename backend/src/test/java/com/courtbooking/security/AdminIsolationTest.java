package com.courtbooking.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

import com.courtbooking.api.model.Sport;
import com.courtbooking.identity.ClubRole;
import com.courtbooking.shared.Ids;
import com.courtbooking.testing.IntegrationTest;
import com.jayway.jsonpath.JsonPath;
import java.io.IOException;
import java.io.Reader;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import org.yaml.snakeyaml.Yaml;
import tools.jackson.databind.ObjectMapper;

/**
 * Contract-driven tenant isolation and role enforcement for every {@code /admin/**} operation
 * in {@code docs/contracts/openapi.yaml}. Any new admin controller is picked up automatically.
 */
class AdminIsolationTest extends IntegrationTest {

    private static final List<String> METHODS = List.of("get", "post", "put", "patch", "delete");
    private static final ZoneId CORDOBA = ZoneId.of("America/Argentina/Cordoba");
    private static final LocalDate TODAY = LocalDate.of(2027, 1, 8);
    private static final ObjectMapper JSON = new ObjectMapper();

    /**
     * Admin tags whose controllers are not implemented yet:
     * {@code admin-series} until T-207, {@code admin-stats} until T-303.
     * As soon as a controller handles an operation, this test exercises it automatically.
     */
    private static final Set<String> UNIMPLEMENTED_TAGS = Set.of("admin-series", "admin-stats");

    private static final Map<String, Object> CONTRACT = loadContract();
    private static final List<AdminOperation> ADMIN_OPERATIONS = loadAdminOperations(CONTRACT);

    record QueryParam(String name, boolean required, @Nullable String type, @Nullable String format) {
    }

    record AdminOperation(String method, String path, String operationId, String tag,
                          @Nullable String requiredRole, List<QueryParam> queryParams,
                          @Nullable Object requestBodySchema) {

        @Override
        public String toString() {
            return method + " " + path + " (" + operationId + ")";
        }
    }

    private record ClubFixture(UUID clubId, UUID courtId, UUID ruleId, UUID bookingId, UUID seriesId,
                               UUID removableMemberId) {
    }

    @Autowired
    private MockMvc mvc;

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping handlerMapping;

    private UUID ownerA;
    private UUID staffA;
    private ClubFixture clubA;
    private ClubFixture clubB;

    @BeforeEach
    void setUpClubs() {
        ownerA = data.user("owner-a@example.com", "Owner A");
        staffA = data.user("staff-a@example.com", "Staff A");
        UUID ownerB = data.user("owner-b@example.com", "Owner B");
        UUID staffB = data.user("staff-b@example.com", "Staff B");
        // Candidate user for POST /members so removing ClubAccess would return 201, not 422.
        data.user("candidate@example.com", "Candidate User");

        clubA = createClub("club-a", "Club A", ownerA, staffA);
        clubB = createClub("club-b", "Club B", ownerB, staffB);
    }

    static List<AdminOperation> adminOperations() {
        return ADMIN_OPERATIONS;
    }

    static List<AdminOperation> ownerOnlyOperations() {
        return ADMIN_OPERATIONS.stream()
                .filter(op -> "OWNER".equals(op.requiredRole()))
                .toList();
    }

    @Test
    void everyAdminOperationDeclaresARequiredRoleAndImplementedTagsHaveControllers() {
        assertThat(ADMIN_OPERATIONS).isNotEmpty();
        for (AdminOperation op : ADMIN_OPERATIONS) {
            assertThat(op.requiredRole())
                    .as("x-required-role on %s", op)
                    .isIn("STAFF", "OWNER");
            if (!UNIMPLEMENTED_TAGS.contains(op.tag())) {
                assertThat(hasController(op))
                        .as("Controller mapping must exist for %s (tag %s)", op, op.tag())
                        .isTrue();
            }
        }
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("adminOperations")
    void ac_01_08_memberOfClubACannotCallAnyAdminOperationOfClubB(AdminOperation op) throws Exception {
        if (!hasController(op)) {
            assertThat(UNIMPLEMENTED_TAGS)
                    .as("No controller handles %s; add a controller or list tag %s if unimplemented", op, op.tag())
                    .contains(op.tag());
            return;
        }

        MockHttpServletResponse response = mvc.perform(buildRequest(op, clubB)
                        .with(user(ownerA.toString()))
                        .with(csrf()))
                .andReturn()
                .getResponse();

        assertThat(response.getStatus())
                .as("Member of club A calling %s on club B must get 404, body=%s", op, response.getContentAsString())
                .isEqualTo(404);
        assertThat((String) JsonPath.read(response.getContentAsString(), "$.code"))
                .isEqualTo("NOT_FOUND");
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("ownerOnlyOperations")
    void ac_01_09_staffCannotCallOwnerOnlyAdminOperations(AdminOperation op) throws Exception {
        if (!hasController(op)) {
            assertThat(UNIMPLEMENTED_TAGS)
                    .as("No controller handles %s; add a controller or list tag %s if unimplemented", op, op.tag())
                    .contains(op.tag());
            return;
        }

        MockHttpServletResponse response = mvc.perform(buildRequest(op, clubA)
                        .with(user(staffA.toString()))
                        .with(csrf()))
                .andReturn()
                .getResponse();

        assertThat(response.getStatus())
                .as("STAFF calling OWNER operation %s must get 403, body=%s", op, response.getContentAsString())
                .isEqualTo(403);
        assertThat((String) JsonPath.read(response.getContentAsString(), "$.code"))
                .isEqualTo("FORBIDDEN");
    }

    private ClubFixture createClub(String slug, String name, UUID ownerId, UUID staffId) {
        UUID clubId = data.club().slug(slug).name(name).insert();
        data.member(clubId, ownerId, ClubRole.OWNER);
        data.member(clubId, staffId, ClubRole.STAFF);
        UUID courtId = data.court(clubId).name("Cancha 1").sport(Sport.PADEL).slotMinutes(90).displayOrder(0).insert();
        for (int weekday = 1; weekday <= 7; weekday++) {
            data.openingHours(clubId, weekday, 540, 1440);
        }
        UUID ruleId = data.priceRule(clubId).court(courtId).price(2_400_000).insert();
        // Confirmed booking that already started so PATCH (COMPLETED/NO_SHOW) and cancel both succeed without ClubAccess.
        Instant startedStart = TODAY.atTime(LocalTime.of(9, 0)).atZone(CORDOBA).toInstant();
        Instant startedEnd = TODAY.atTime(LocalTime.of(10, 30)).atZone(CORDOBA).toInstant();
        UUID bookingId = data.booking(clubId, courtId).between(startedStart, startedEnd).insert();
        UUID seriesId = insertSeries(clubId, courtId);
        return new ClubFixture(clubId, courtId, ruleId, bookingId, seriesId, staffId);
    }

    private UUID insertSeries(UUID clubId, UUID courtId) {
        UUID seriesId = Ids.next();
        jdbc.sql("""
                        INSERT INTO booking_series
                            (id, club_id, court_id, weekday, starts_minute, ends_minute, starts_on, ends_on, customer_name)
                        VALUES
                            (:id, :clubId, :courtId, 5, 1080, 1170, DATE '2027-01-15', DATE '2027-02-05', 'Series Club')
                        """)
                .param("id", seriesId)
                .param("clubId", clubId)
                .param("courtId", courtId)
                .update();
        return seriesId;
    }

    private boolean hasController(AdminOperation op) {
        String expectedPath = "/api/v1" + op.path();
        RequestMethod expectedMethod = RequestMethod.valueOf(op.method());
        for (RequestMappingInfo info : handlerMapping.getHandlerMethods().keySet()) {
            Set<RequestMethod> methods = info.getMethodsCondition().getMethods();
            if (!methods.contains(expectedMethod)) {
                continue;
            }
            if (info.getPathPatternsCondition() != null
                    && info.getPathPatternsCondition().getPatternValues().contains(expectedPath)) {
                return true;
            }
        }
        return false;
    }

    private MockHttpServletRequestBuilder buildRequest(AdminOperation op, ClubFixture target) {
        String resolvedPath = op.path()
                .replace("{clubId}", target.clubId().toString())
                .replace("{courtId}", target.courtId().toString())
                .replace("{ruleId}", target.ruleId().toString())
                .replace("{bookingId}", target.bookingId().toString())
                .replace("{seriesId}", target.seriesId().toString())
                .replace("{userId}", target.removableMemberId().toString())
                .replaceAll("\\{\\w+Id}", UUID.randomUUID().toString());

        MockHttpServletRequestBuilder builder = request(HttpMethod.valueOf(op.method()), "/api/v1" + resolvedPath);
        for (QueryParam param : op.queryParams()) {
            if (param.required()) {
                builder.queryParam(param.name(), queryValue(param));
            }
        }
        if (op.requestBodySchema() != null) {
            builder.contentType(MediaType.APPLICATION_JSON)
                    .content(validBody(op, target));
        }
        return builder;
    }

    private static String queryValue(QueryParam param) {
        return switch (param.name()) {
            case "date" -> "2027-01-08";
            case "from" -> "2027-01-01";
            case "to" -> "2027-01-10";
            default -> "date".equals(param.format()) ? "2027-01-08"
                    : "integer".equals(param.type()) ? "1" : "test";
        };
    }

    private String validBody(AdminOperation op, ClubFixture target) {
        return switch (op.operationId()) {
            case "adminUpdateClub" -> """
                    {
                      "name": "Club Updated",
                      "description": "Updated",
                      "address": "Av. 123",
                      "city": "Córdoba",
                      "phone": "+54 351 555 0100",
                      "policy": {
                        "depositPercent": 30,
                        "holdMinutes": 10,
                        "cancellationDeadlineHours": 24,
                        "guestBookingWindowDays": 7,
                        "memberBookingWindowDays": 14,
                        "loyaltyEnabled": false,
                        "loyaltyMinCompleted": 5,
                        "loyaltyDepositPercent": 15
                      }
                    }
                    """;
            case "adminCreateCourt", "adminUpdateCourt" -> """
                    {
                      "name": "Cancha Nueva",
                      "sport": "PADEL",
                      "indoor": true,
                      "slotMinutes": 90,
                      "active": true,
                      "displayOrder": 2
                    }
                    """;
            case "adminReplaceOpeningHours" -> """
                    [{"weekday": 1, "opensMinute": 540, "closesMinute": 1440}]
                    """;
            case "adminCreatePriceRule", "adminUpdatePriceRule" -> """
                    {
                      "name": "Tarifa Base",
                      "courtId": "%s",
                      "weekdays": [1, 2, 3, 4, 5],
                      "startsMinute": 540,
                      "endsMinute": 1440,
                      "priceCents": 2400000,
                      "priority": 1
                    }
                    """.formatted(target.courtId());
            case "adminAddMember" -> """
                    {"email": "candidate@example.com", "role": "STAFF"}
                    """;
            case "adminCreateBooking" -> """
                    {
                      "kind": "MANUAL",
                      "courtId": "%s",
                      "startsAt": "2027-01-09T21:00:00Z",
                      "endsAt": "2027-01-09T22:30:00Z",
                      "customerName": "Juan Pérez",
                      "customerPhone": "+54 351 555 0102"
                    }
                    """.formatted(target.courtId());
            case "adminUpdateBooking" -> """
                    {"status": "COMPLETED", "balancePaid": true, "notes": "Paid at desk"}
                    """;
            case "adminCancelBooking" -> """
                    {"reason": "Court maintenance"}
                    """;
            case "adminCreateSeries" -> """
                    {
                      "courtId": "%s",
                      "weekday": 5,
                      "startsMinute": 1080,
                      "endsMinute": 1170,
                      "startsOn": "2027-01-15",
                      "endsOn": "2027-01-29",
                      "customerName": "Grupo Viernes",
                      "skipConflicts": false
                    }
                    """.formatted(target.courtId());
            default -> JSON.writeValueAsString(synthesize(op.requestBodySchema(), target));
        };
    }

    @SuppressWarnings("unchecked")
    private Object synthesize(Object schemaObj, ClubFixture target) {
        Map<String, Object> schema = resolveSchema((Map<String, Object>) schemaObj);
        String type = (String) schema.get("type");
        if ("array".equals(type)) {
            return List.of(synthesize(schema.get("items"), target));
        }
        if ("object".equals(type) || schema.containsKey("properties")) {
            Map<String, Object> result = new LinkedHashMap<>();
            Map<String, Object> props = (Map<String, Object>) schema.getOrDefault("properties", Map.of());
            List<String> required = (List<String>) schema.getOrDefault("required", List.of());
            for (String field : required) {
                Object propSchema = props.get(field);
                if (propSchema != null) {
                    result.put(field, synthesizeField(field, (Map<String, Object>) propSchema, target));
                }
            }
            return result;
        }
        return synthesizeScalar(null, schema, target);
    }

    private Object synthesizeField(String field, Map<String, Object> rawSchema, ClubFixture target) {
        Map<String, Object> schema = resolveSchema(rawSchema);
        String type = (String) schema.get("type");
        if ("object".equals(type) || "array".equals(type) || schema.containsKey("properties")) {
            return synthesize(schema, target);
        }
        return synthesizeScalar(field, schema, target);
    }

    @SuppressWarnings("unchecked")
    private Object synthesizeScalar(@Nullable String field, Map<String, Object> schema, ClubFixture target) {
        if (schema.containsKey("enum")) {
            return ((List<Object>) schema.get("enum")).getFirst();
        }
        String type = String.valueOf(schema.get("type"));
        String format = (String) schema.get("format");
        if ("uuid".equals(format)) {
            if ("courtId".equals(field)) {
                return target.courtId().toString();
            }
            return UUID.randomUUID().toString();
        }
        return switch (type) {
            case "boolean" -> false;
            case "integer", "number" -> schema.getOrDefault("minimum", 1);
            case "string" -> {
                if ("date".equals(format)) {
                    yield "2027-01-10";
                }
                if ("date-time".equals(format)) {
                    yield "2027-01-10T18:00:00Z";
                }
                if ("email".equals(format)) {
                    yield "candidate@example.com";
                }
                yield "Test value";
            }
            default -> "test";
        };
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> resolveSchema(Map<String, Object> schema) {
        String ref = (String) schema.get("$ref");
        if (ref == null) {
            return schema;
        }
        String name = ref.substring("#/components/schemas/".length());
        Map<String, Object> components = (Map<String, Object>) CONTRACT.get("components");
        Map<String, Object> schemas = (Map<String, Object>) components.get("schemas");
        return (Map<String, Object>) schemas.get(name);
    }

    @SuppressWarnings("unchecked")
    private static List<AdminOperation> loadAdminOperations(Map<String, Object> contract) {
        Map<String, Object> components = (Map<String, Object>) contract.get("components");
        Map<String, Object> componentParams = (Map<String, Object>) components.getOrDefault("parameters", Map.of());
        List<AdminOperation> operations = new ArrayList<>();
        Map<String, Object> paths = (Map<String, Object>) contract.get("paths");
        paths.forEach((path, pathItemObj) -> {
            if (!path.startsWith("/admin/")) {
                return;
            }
            Map<String, Object> pathItem = (Map<String, Object>) pathItemObj;
            pathItem.forEach((method, opObj) -> {
                if (!METHODS.contains(method)) {
                    return;
                }
                Map<String, Object> op = (Map<String, Object>) opObj;
                List<String> tags = (List<String>) op.getOrDefault("tags", List.of());
                String tag = tags.isEmpty() ? "" : tags.getFirst();
                String operationId = String.valueOf(op.get("operationId"));
                String requiredRole = (String) op.get("x-required-role");
                List<QueryParam> queryParams = extractQueryParams(op, componentParams);
                Object bodySchema = extractBodySchema(op);
                operations.add(new AdminOperation(method.toUpperCase(), path, operationId, tag,
                        requiredRole, queryParams, bodySchema));
            });
        });
        return List.copyOf(operations);
    }

    @SuppressWarnings("unchecked")
    private static List<QueryParam> extractQueryParams(Map<String, Object> op, Map<String, Object> componentParams) {
        List<Map<String, Object>> params = (List<Map<String, Object>>) op.getOrDefault("parameters", List.of());
        List<QueryParam> result = new ArrayList<>();
        for (Map<String, Object> raw : params) {
            Map<String, Object> param = raw;
            if (raw.containsKey("$ref")) {
                String ref = String.valueOf(raw.get("$ref"));
                param = (Map<String, Object>) componentParams.get(ref.substring("#/components/parameters/".length()));
            }
            if ("query".equals(param.get("in"))) {
                Map<String, Object> schema = (Map<String, Object>) param.getOrDefault("schema", Map.of());
                result.add(new QueryParam(
                        String.valueOf(param.get("name")),
                        Boolean.TRUE.equals(param.get("required")),
                        (String) schema.get("type"),
                        (String) schema.get("format")));
            }
        }
        return List.copyOf(result);
    }

    @SuppressWarnings("unchecked")
    private static @Nullable Object extractBodySchema(Map<String, Object> op) {
        Map<String, Object> requestBody = (Map<String, Object>) op.get("requestBody");
        if (requestBody == null) {
            return null;
        }
        Map<String, Object> content = (Map<String, Object>) requestBody.get("content");
        if (content == null || !content.containsKey("application/json")) {
            return null;
        }
        Map<String, Object> json = (Map<String, Object>) content.get("application/json");
        return json.get("schema");
    }

    private static Map<String, Object> loadContract() {
        try (Reader reader = Files.newBufferedReader(Path.of("..", "docs", "contracts", "openapi.yaml"))) {
            return new Yaml().load(reader);
        } catch (IOException exception) {
            throw new UncheckedIOException(exception);
        }
    }
}
