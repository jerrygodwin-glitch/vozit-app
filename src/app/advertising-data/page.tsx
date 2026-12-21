import AdvertisingDataClient from './AdvertisingDataClient'

export const metadata = {
  title: 'Verified Location Intelligence — VozIt!',
  description: "Advertising, retail, and real-estate data licensed from VozIt's consent-verified, GroundStamp-authenticated citizen journalism network -- not scraped from an app's background location access.",
}

export default function AdvertisingDataPage() {
  return <AdvertisingDataClient />
}
