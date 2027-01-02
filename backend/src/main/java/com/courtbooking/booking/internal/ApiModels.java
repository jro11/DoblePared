package com.courtbooking.booking.internal;

import com.courtbooking.api.model.Court;
import com.courtbooking.club.CourtInfo;

/** Shapes of the contract that controllers answer with. */
public final class ApiModels {

    private ApiModels() {
    }

    public static Court court(CourtInfo court) {
        return new Court(court.id(), court.name(), court.sport(), court.indoor(),
                Court.SlotMinutesEnum.fromValue(court.slotMinutes()));
    }
}
