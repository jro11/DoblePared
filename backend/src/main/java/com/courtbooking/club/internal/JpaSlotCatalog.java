package com.courtbooking.club.internal;

import com.courtbooking.api.model.ErrorCode;
import com.courtbooking.club.OpeningWindow;
import com.courtbooking.club.PricedSlot;
import com.courtbooking.club.SlotCatalog;
import com.courtbooking.shared.ApiException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
class JpaSlotCatalog implements SlotCatalog {

    private final ClubRepository clubs;
    private final CourtRepository courts;
    private final OpeningHoursRepository openingHours;
    private final PriceRuleRepository priceRules;

    JpaSlotCatalog(ClubRepository clubs, CourtRepository courts,
            OpeningHoursRepository openingHours, PriceRuleRepository priceRules) {
        this.clubs = clubs;
        this.courts = courts;
        this.openingHours = openingHours;
        this.priceRules = priceRules;
    }

    @Override
    public boolean isOpen(UUID clubId, LocalDate date) {
        return openingHours.findByIdClubIdAndIdWeekday(clubId, date.getDayOfWeek().getValue()).isPresent();
    }

    @Override
    public Optional<OpeningWindow> openingHours(UUID clubId, LocalDate date) {
        return openingHours.findByIdClubIdAndIdWeekday(clubId, date.getDayOfWeek().getValue())
                .map(hours -> new OpeningWindow(hours.getOpensMinute(), hours.getClosesMinute()));
    }

    @Override
    public List<PricedSlot> slots(UUID clubId, LocalDate date) {
        ClubEntity club = clubs.findById(clubId)
                .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND));
        OpeningHoursEntity hours = openingHours
                .findByIdClubIdAndIdWeekday(clubId, date.getDayOfWeek().getValue())
                .orElse(null);
        if (hours == null) {
            return List.of();
        }
        List<CourtEntity> activeCourts = courts.findByClubIdAndActiveTrueOrderByDisplayOrderAscNameAsc(clubId);
        if (activeCourts.isEmpty()) {
            return List.of();
        }
        List<Pricing.Rule> rules = rulesOf(clubId);
        ZoneId zone = club.getTimezone();
        List<PricedSlot> result = new ArrayList<>();
        for (CourtEntity court : activeCourts) {
            result.addAll(Pricing.slotsForCourt(
                    court.getId(), court.getSlotMinutes(), date, zone,
                    hours.getOpensMinute(), hours.getClosesMinute(), rules));
        }
        return List.copyOf(result);
    }

    @Override
    public OptionalLong price(UUID courtId, Instant startsAt, Instant endsAt) {
        if (startsAt == null || endsAt == null || !endsAt.isAfter(startsAt)) {
            return OptionalLong.empty();
        }
        CourtEntity court = courts.findById(courtId).orElse(null);
        if (court == null || !court.isActive()) {
            return OptionalLong.empty();
        }
        ClubEntity club = clubs.findById(court.getClubId()).orElse(null);
        if (club == null) {
            return OptionalLong.empty();
        }
        ZoneId zone = club.getTimezone();
        LocalDate startDate = startsAt.atZone(zone).toLocalDate();
        LocalDate endDate = endsAt.atZone(zone).toLocalDate();
        List<Pricing.Rule> rules = rulesOf(club.getId());

        // Inspect the club days of the day before the start, the start, and the end.
        // Earlier club days win if a past-midnight slot overlaps the next day's opening.
        Set<LocalDate> candidateDays = new LinkedHashSet<>();
        candidateDays.add(startDate.minusDays(1));
        candidateDays.add(startDate);
        candidateDays.add(endDate);

        Map<Instant, PricedSlot> slotsByStart = new LinkedHashMap<>();
        for (LocalDate day : candidateDays) {
            OpeningHoursEntity hours = openingHours
                    .findByIdClubIdAndIdWeekday(club.getId(), day.getDayOfWeek().getValue())
                    .orElse(null);
            if (hours == null) {
                continue;
            }
            for (PricedSlot slot : Pricing.slotsForCourt(
                    court.getId(), court.getSlotMinutes(), day, zone,
                    hours.getOpensMinute(), hours.getClosesMinute(), rules)) {
                slotsByStart.putIfAbsent(slot.startsAt(), slot);
            }
        }
        return Pricing.priceForRange(List.copyOf(slotsByStart.values()), startsAt, endsAt);
    }

    @Override
    public long deposit(long priceCents, int depositPercent) {
        return Pricing.deposit(priceCents, depositPercent);
    }

    @Override
    public long openMinutes(UUID clubId, LocalDate date) {
        OpeningHoursEntity hours = openingHours
                .findByIdClubIdAndIdWeekday(clubId, date.getDayOfWeek().getValue())
                .orElse(null);
        if (hours == null) {
            return 0L;
        }
        long activeCourts = courts.countByClubIdAndActiveTrue(clubId);
        return (long) (hours.getClosesMinute() - hours.getOpensMinute()) * activeCourts;
    }

    private List<Pricing.Rule> rulesOf(UUID clubId) {
        return priceRules.findByClubIdOrderByPriorityDescIdAsc(clubId).stream()
                .map(Pricing.Rule::fromEntity)
                .toList();
    }
}
