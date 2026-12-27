package org.fabt.hmis.adapter;

import java.util.List;

import org.fabt.hmis.domain.HmisInventoryRecord;
import org.fabt.hmis.domain.HmisVendorConfig;
import org.springframework.stereotype.Component;

/**
 * WellSky takes CSV files rather than an API call, and we have no way of delivering one yet.
 * Says so, instead of letting the push be recorded as sent (#350).
 */
@Component
public class WellSkyAdapter implements HmisVendorAdapter {

    @Override
    public void push(List<HmisInventoryRecord> records, HmisVendorConfig config) {
        throw new UnsupportedOperationException("Nothing was sent: delivery to WellSky is not implemented");
    }

    @Override
    public String vendorType() {
        return "WELLSKY";
    }
}
